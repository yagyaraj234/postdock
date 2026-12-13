import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomBytes } from "node:crypto";
import { signedIn } from "../../../../lib/auth";
import { equal } from "../../../../lib/security";
import { connect, RenewalRequired } from "../../../../lib/accounts";
import { api, linkedinTokenUrl } from "../../../../lib/providers";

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
  if (!(await signedIn())) return new Response("Sign in first.", { status: 401 });
  const { channel } = await ctx.params;
  if (channel !== "instagram" && channel !== "threads" && channel !== "linkedin")
    return new Response(null, { status: 404 });
  const base = process.env.APP_URL!;
  const redirect_uri = base + "/api/connect/" + channel;
  const client_id = process.env[channel.toUpperCase() + "_APP_ID"];
  const client_secret = process.env[channel.toUpperCase() + "_APP_SECRET"];
  const finish = (result: string) =>
    NextResponse.redirect(base + "/accounts?connection=" + result + "&channel=" + channel);
  if (!client_id || !client_secret) return finish("setup");
  const [auth, exchange, scope] = flows[channel];
  const jar = await cookies();
  const query = new URL(req.url).searchParams;
  const key = "state_" + channel;
  if (query.has("error")) return finish(query.get("error") === "access_denied" ? "denied" : "failed");
  const code = query.get("code");
  if (!code) {
    const state = randomBytes(32).toString("hex");
    jar.set(key, state, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 600,
      secure: base.startsWith("https:"),
      path: "/",
    });
    const url = new URL(auth);
    url.search = new URLSearchParams({
      state,
      redirect_uri,
      client_id,
      response_type: "code",
      scope: channel === "instagram" && process.env.INSTAGRAM_INSIGHTS === "true"
        ? scope + ",instagram_business_manage_insights"
        : scope,
    }).toString();
    if (channel === "instagram") {
      url.searchParams.set("force_authentication", "1");
      url.searchParams.set("enable_fb_login", "0");
    }
    return NextResponse.redirect(url);
  }
  if (!equal(query.get("state") || "", jar.get(key)?.value)) return finish("expired");
  jar.delete(key);
  try {
    const params = {
      client_id,
      client_secret,
      code,
      grant_type: "authorization_code",
      redirect_uri,
    };
    const body = channel === "instagram" ? new FormData() : new URLSearchParams();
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
    await connect({ channel, token: data.access_token }, data.expires_in, data.refresh_token);
    return finish("success");
  } catch (error) {
    return finish(error instanceof RenewalRequired ? "renewal" : "failed");
  }
}
