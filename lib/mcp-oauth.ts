import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { mcpGrantScopes, mcpOAuthGrants, mcpOAuthRefreshTokens } from "./schema";

export const codexClient = "postdock-codex";
export const protectedResourcePath = "/.well-known/oauth-protected-resource/mcp";
export const oauthScope = "postdock";
export const mcpGrantScope = z.enum(mcpGrantScopes);
export const oauthIssuer = () => process.env.APP_URL!;
export const mcpResource = () => oauthIssuer() + "/mcp";
const loopback = z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/callback$/)
  .refine((value) => URL.canParse(value));
const codeValue = /^[A-Za-z0-9_-]{43}$/;
const accessPrefix = "pda_";
const refreshPrefix = "pdr_";
const accessLifetime = 900;
const clock = sql`clock_timestamp()`;
export const digest = (value: string, encoding: "hex" | "base64url" = "hex") =>
  createHash("sha256").update(value).digest(encoding);

export const oauthHeaders = { "Cache-Control": "no-store", Pragma: "no-cache" };
export function oauthError(error: string, status = 400) {
  return Response.json({ error }, { status, headers: oauthHeaders });
}

export async function oauthForm(request: Request) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    !request.body) return;

  let remaining = 8192;
  const bytes = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, stream) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new Error("OAuth request too large.");
      stream.enqueue(chunk);
    },
  }));
  const body = await new Response(bytes).text().catch(() => null);
  if (body === null) return;
  const form = new URLSearchParams(body);
  if ([...form.keys()].some((key) => form.getAll(key).length !== 1)) return;
  return form;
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

export async function approveMcp(request: AuthorizationRequest, scope: z.infer<typeof mcpGrantScope>) {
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

const exchangeCode = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().regex(codeValue),
  client_id: z.literal(codexClient),
  redirect_uri: loopback,
  resource: z.string().max(2048),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});
const exchangeRefresh = z.object({
  grant_type: z.literal("refresh_token"),
  refresh_token: z.string().regex(/^pdr_[A-Za-z0-9_-]{43}$/),
  client_id: z.literal(codexClient),
  resource: z.string().max(2048),
  scope: z.literal(oauthScope).optional(),
});
export const exchangeSchema = z.discriminatedUnion("grant_type", [exchangeCode, exchangeRefresh]);
type Exchange = z.infer<typeof exchangeSchema>;

export async function exchangeMcpToken(exchange: Exchange) {
  const access = accessPrefix + randomBytes(32).toString("base64url");
  const refresh = refreshPrefix + randomBytes(32).toString("base64url");
  const accessSettings = {
    accessHash: digest(access),
    accessExpiresAt: new Date(Date.now() + accessLifetime * 1000),
  };
  const validGrant = and(
    eq(mcpOAuthGrants.clientId, exchange.client_id),
    eq(mcpOAuthGrants.resource, exchange.resource),
    isNull(mcpOAuthGrants.revokedAt),
    gt(mcpOAuthGrants.grantExpiresAt, clock),
  );

  return db.transaction(async (tx) => {
    let grantId: string;
    if (exchange.grant_type === "authorization_code") {
      const [grant] = await tx.update(mcpOAuthGrants).set(accessSettings).where(and(
        validGrant,
        eq(mcpOAuthGrants.codeHash, digest(exchange.code)),
        eq(mcpOAuthGrants.redirectUri, exchange.redirect_uri),
        eq(mcpOAuthGrants.challenge, digest(exchange.code_verifier, "base64url")),
        isNull(mcpOAuthGrants.accessHash),
        gt(mcpOAuthGrants.codeExpiresAt, clock),
      )).returning({ id: mcpOAuthGrants.id });
      if (!grant) return;
      grantId = grant.id;
    } else {
      const hash = digest(exchange.refresh_token);
      const [token] = await tx.select({ grantId: mcpOAuthRefreshTokens.grantId })
        .from(mcpOAuthRefreshTokens).where(eq(mcpOAuthRefreshTokens.hash, hash));
      if (!token) return;
      // Serialize rotation and replay detection on the grant, including across workers.
      const [grant] = await tx.select({ id: mcpOAuthGrants.id }).from(mcpOAuthGrants)
        .where(and(eq(mcpOAuthGrants.id, token.grantId), validGrant)).for("update");
      if (!grant) return;
      grantId = grant.id;
      const [used] = await tx.update(mcpOAuthRefreshTokens).set({ usedAt: clock }).where(and(
        eq(mcpOAuthRefreshTokens.hash, hash),
        isNull(mcpOAuthRefreshTokens.usedAt),
      )).returning({ hash: mcpOAuthRefreshTokens.hash });
      if (!used) {
        await tx.update(mcpOAuthGrants).set({ revokedAt: clock }).where(eq(mcpOAuthGrants.id, grantId));
        return;
      }
      await tx.update(mcpOAuthGrants).set(accessSettings).where(eq(mcpOAuthGrants.id, grantId));
    }

    await tx.insert(mcpOAuthRefreshTokens).values({ hash: digest(refresh), grantId });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: accessLifetime,
      scope: oauthScope,
    };
  });
}

export async function revokeMcpToken(token: string) {
  const hash = digest(token);
  const match = token.startsWith(refreshPrefix)
    ? eq(mcpOAuthGrants.id, db.select({ grantId: mcpOAuthRefreshTokens.grantId })
      .from(mcpOAuthRefreshTokens).where(eq(mcpOAuthRefreshTokens.hash, hash)))
    : eq(mcpOAuthGrants.accessHash, hash);
  await db.update(mcpOAuthGrants).set({ revokedAt: clock }).where(and(
    match,
    eq(mcpOAuthGrants.clientId, codexClient),
    eq(mcpOAuthGrants.resource, mcpResource()),
    isNull(mcpOAuthGrants.revokedAt),
  ));
}

export async function listMcpGrants() {
  return db.select({
    id: mcpOAuthGrants.id,
    scope: mcpOAuthGrants.scope,
    createdAt: mcpOAuthGrants.createdAt,
  }).from(mcpOAuthGrants).where(and(
    eq(mcpOAuthGrants.resource, mcpResource()),
    isNotNull(mcpOAuthGrants.accessHash),
    isNull(mcpOAuthGrants.revokedAt),
    gt(mcpOAuthGrants.grantExpiresAt, clock),
  )).orderBy(desc(mcpOAuthGrants.createdAt), desc(mcpOAuthGrants.id));
}

export async function revokeMcpGrant(id: string) {
  await db.update(mcpOAuthGrants).set({ revokedAt: clock }).where(and(
    eq(mcpOAuthGrants.id, id),
    eq(mcpOAuthGrants.resource, mcpResource()),
    isNull(mcpOAuthGrants.revokedAt),
  ));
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
  return mcpGrantScope.safeParse(grant?.scope).data;
}
