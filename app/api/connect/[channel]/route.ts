import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { equal } from "../../../../lib/security";
import {
  connect,
  connectWorkspace,
  InstagramConnectError,
  RenewalRequired,
} from "../../../../lib/accounts";
import { currentWorkspace } from "../../../../lib/workspace";
import { api, facebookGraph, linkedinTokenUrl } from "../../../../lib/providers";

import { socialProvider } from "../../../../lib/social/registry";

const flows = {
  instagram: [
    "https://www.instagram.com/oauth/authorize",
    "https://api.instagram.com/oauth/access_token",
    "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_messages",
  ],
  threads: [
    "https://threads.net/oauth/authorize",
    "https://graph.threads.net/oauth/access_token",
    "threads_basic,threads_content_publish",
  ],
  linkedin: [
    "https://www.linkedin.com/oauth/v2/authorization",
    linkedinTokenUrl,
    "openid profile w_member_social",
  ],
};
export async function GET(req: Request, ctx: { params: Promise<{ channel: string }> }) {
  const workspace = await currentWorkspace();
  if (!workspace) return new Response("Sign in first.", { status: 401 });
  const legacy = workspace.mode === "legacy";
  const { channel } = await ctx.params;
  if (!legacy && !["instagram", "threads", "linkedin"].includes(channel))
    return new Response(null, { status: 404 });
  const connectForWorkspace = (
    input: Parameters<typeof connect>[0],
    ttl?: number,
    refreshToken?: string,
    grantedScope?: string,
  ) => legacy
    ? connect(input, ttl, refreshToken, grantedScope)
    : connectWorkspace(workspace, input, ttl, refreshToken, grantedScope);
  const provider = socialProvider(channel);
  if (provider) {
    const base = process.env.APP_URL!;
    const finish = (result: string) => NextResponse.redirect(base + "/accounts?connection=" + result + "&channel=" + channel);
    const clientId = process.env[channel.toUpperCase() + "_APP_ID"];
    const clientSecret = process.env[channel.toUpperCase() + "_APP_SECRET"];
    if (!provider.authorize || !provider.exchange || !clientId || !clientSecret) return finish("setup");
    const jar = await cookies();
    const key = "state_" + channel;
    const query = new URL(req.url).searchParams;
    const redirectUri = base + "/api/connect/" + channel;
    try {
      if (!query.has("code") && !query.has("error")) {
        const state = randomBytes(32).toString("hex");
        const verifier = randomBytes(48).toString("base64url");
        jar.set(key, workspace.id + "." + state + "." + verifier, { httpOnly: true, sameSite: "lax", maxAge: 600, secure: base.startsWith("https:"), path: "/" });
        return NextResponse.redirect(await provider.authorize({ state, verifier, redirectUri, clientId, clientSecret }));
      }
      const [stateWorkspace, state, verifier] = (jar.get(key)?.value || "").split(".");
      jar.delete(key);
      if (stateWorkspace !== workspace.id || !verifier || !equal(query.get("state") || "", state)) return finish("expired");
      if (query.has("error")) return finish("denied");
      const grant = await provider.exchange({ state, verifier, redirectUri, clientId, clientSecret }, query.get("code")!);
      await connectForWorkspace({ channel: channel as "youtube" | "reddit" | "x", token: grant.access_token }, grant.expires_in, grant.refresh_token, grant.scope);
      return finish("success");
    } catch {
      return finish("failed");
    }
  }
  if (channel !== "instagram" && channel !== "threads" && channel !== "linkedin")
    return new Response(null, { status: 404 });
  const base = process.env.APP_URL!;
  const redirect_uri = base + "/api/connect/" + channel;
  const client_id = process.env[channel.toUpperCase() + "_APP_ID"];
  const client_secret = process.env[channel.toUpperCase() + "_APP_SECRET"];
  const finish = (result: string) =>
    NextResponse.redirect(base + "/accounts?connection=" + result + "&channel=" + channel);
  if (!client_id || !client_secret) return finish("setup");
  const configId = channel === "instagram" && process.env.INSTAGRAM_CONFIG_ID;
  const [auth, exchange, scope] = flows[channel];
  const jar = await cookies();
  const query = new URL(req.url).searchParams;
  const key = "state_" + channel;
  if (query.has("error")) return finish(query.get("error") === "access_denied" ? "denied" : "failed");
  const code = query.get("code");
  if (!code) {
    const state = randomBytes(32).toString("hex");
    jar.set(key, workspace.id + "." + state, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 600,
      secure: base.startsWith("https:"),
      path: "/",
    });
    const url = new URL(configId ? "https://www.facebook.com/dialog/oauth" : auth);
    url.search = new URLSearchParams({
      state,
      redirect_uri,
      client_id,
      response_type: "code",
    }).toString();
    if (configId) {
      url.searchParams.set("config_id", configId);
      url.searchParams.set("override_default_response_type", "true");
      url.searchParams.set("prompt", "login");
    } else if (channel === "instagram") {
      url.searchParams.set("scope", process.env.INSTAGRAM_INSIGHTS === "true"
        ? scope + ",instagram_business_manage_insights" : scope);
      url.searchParams.set("force_authentication", "1");
      url.searchParams.set("enable_fb_login", "0");
    } else {
      url.searchParams.set("scope", scope);
    }
    return NextResponse.redirect(url);
  }
  const [stateWorkspace, state] = (jar.get(key)?.value || "").split(".");
  if (stateWorkspace !== workspace.id || !equal(query.get("state") || "", state)) return finish("expired");
  jar.delete(key);
  try {
    const params = { client_id, client_secret, code, redirect_uri };
    if (configId) {
      const data = await api(facebookGraph + "/oauth/access_token?" + new URLSearchParams(params));
      await connectForWorkspace({ channel, token: data.access_token }, data.expires_in);
      return finish("success");
    }
    const body = channel === "instagram" ? new FormData() : new URLSearchParams();
    body.set("grant_type", "authorization_code");
    for (const [key, value] of Object.entries(params)) body.set(key, value);
    let data = await api(exchange, undefined, { method: "POST", body });
    if (channel !== "linkedin") {
      const ig = channel === "instagram";
      const tokenUrl = new URL(
        ig ? "https://graph.instagram.com/access_token" : "https://graph.threads.net/access_token",
      );
      tokenUrl.search = new URLSearchParams({
        grant_type: ig ? "ig_exchange_token" : "th_exchange_token",
        client_secret,
        access_token: data.access_token,
      }).toString();
      data = await api(tokenUrl.href);
    }
    await connectForWorkspace({ channel, token: data.access_token }, data.expires_in, data.refresh_token);
    return finish("success");
  } catch (error) {
    if (error instanceof InstagramConnectError) return finish(error.reason);
    return finish(error instanceof RenewalRequired ? "renewal" : "failed");
  }
}
