import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { mcpOAuthGrants } from "./schema";

export const codexClient = "postdock-codex";
export const protectedResourcePath = "/.well-known/oauth-protected-resource/mcp";
export const oauthScope = "postdock";
export const oauthIssuer = () => process.env.APP_URL!;
export const mcpResource = () => oauthIssuer() + "/mcp";
const loopback = z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/callback$/)
  .refine((value) => URL.canParse(value));
const codeValue = /^[A-Za-z0-9_-]{43}$/;
const accessPrefix = "pda_";
const accessLifetime = 900;
const clock = sql`clock_timestamp()`;
export const digest = (value: string, encoding: "hex" | "base64url" = "hex") =>
  createHash("sha256").update(value).digest(encoding);

export const oauthHeaders = { "Cache-Control": "no-store", Pragma: "no-cache" };
export function oauthError(error: string, status = 400) {
  return Response.json({ error }, { status, headers: oauthHeaders });
}

const authorizationRequestSchema = z.object({
  client_id: z.literal(codexClient),
  response_type: z.literal("code"),
  redirect_uri: loopback,
  resource: z.string().max(2048),
  state: z.string().min(1).max(512),
  code_challenge: z.string().regex(codeValue),
  code_challenge_method: z.literal("S256"),
  scope: z.literal(oauthScope).optional(),
});
export type AuthorizationRequest = z.infer<typeof authorizationRequestSchema>;
export function authorizationRequest(values: unknown) {
  const result = authorizationRequestSchema.safeParse(values);
  if (result.success && result.data.resource === mcpResource()) return result.data;
}

export function consentCallback(request: AuthorizationRequest, result: Record<string, string>) {
  const callback = new URL(request.redirect_uri);
  callback.search = new URLSearchParams({ ...result, state: request.state, iss: oauthIssuer() }).toString();
  return callback.href;
}

export async function approveMcp(request: AuthorizationRequest, scope: "read" | "schedule") {
  const code = randomBytes(32).toString("base64url");
  const [grant] = await db.insert(mcpOAuthGrants).values({
    requestHash: digest(JSON.stringify(request)),
    codeHash: digest(code),
    clientId: request.client_id,
    redirectUri: request.redirect_uri,
    resource: request.resource,
    challenge: request.code_challenge,
    scope,
    codeExpiresAt: new Date(Date.now() + 5 * 60_000),
    grantExpiresAt: new Date(Date.now() + 30 * 86400_000),
  }).onConflictDoNothing({ target: mcpOAuthGrants.requestHash }).returning({ id: mcpOAuthGrants.id });
  if (grant) {
    await db.delete(mcpOAuthGrants).where(lt(mcpOAuthGrants.grantExpiresAt, clock));
    return code;
  }
}

export const exchangeSchema = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().regex(codeValue),
  client_id: z.literal(codexClient),
  redirect_uri: loopback,
  resource: z.string().max(2048),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});
export type CodeExchange = z.infer<typeof exchangeSchema>;

export async function exchangeMcpCode(exchange: CodeExchange) {
  const access = accessPrefix + randomBytes(32).toString("base64url");
  const [grant] = await db.update(mcpOAuthGrants).set({
    accessHash: digest(access),
    accessExpiresAt: new Date(Date.now() + accessLifetime * 1000),
  }).where(and(
    eq(mcpOAuthGrants.codeHash, digest(exchange.code)),
    eq(mcpOAuthGrants.clientId, exchange.client_id),
    eq(mcpOAuthGrants.redirectUri, exchange.redirect_uri),
    eq(mcpOAuthGrants.resource, mcpResource()),
    eq(mcpOAuthGrants.challenge, digest(exchange.code_verifier, "base64url")),
    isNull(mcpOAuthGrants.accessHash),
    isNull(mcpOAuthGrants.revokedAt),
    gt(mcpOAuthGrants.codeExpiresAt, clock),
  )).returning({ id: mcpOAuthGrants.id });
  if (grant) {
    return { access_token: access, token_type: "Bearer", expires_in: accessLifetime, scope: oauthScope };
  }
}

export async function oauthMcpScope(authorization: string) {
  const access = /^Bearer (pda_[A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1];
  if (!access) return;
  const [grant] = await db.select({ scope: mcpOAuthGrants.scope }).from(mcpOAuthGrants).where(and(
    eq(mcpOAuthGrants.accessHash, digest(access)),
    eq(mcpOAuthGrants.resource, mcpResource()),
    isNull(mcpOAuthGrants.revokedAt),
    gt(mcpOAuthGrants.accessExpiresAt, clock),
    gt(mcpOAuthGrants.grantExpiresAt, clock),
  ));
  return grant?.scope;
}
