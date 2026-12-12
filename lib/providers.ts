import { InputError } from "./security";

export const instagram =
  "https://graph.instagram.com/" + (process.env.INSTAGRAM_API_VERSION || "v25.0");
export const threads = "https://graph.threads.net/v1.0";
export const telegram = (token: string) => "https://api.telegram.org/bot" + token;
export const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export async function api(url: string, token?: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  const res = await fetch(url, {
    ...options,
    headers,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok)
    throw new InputError(
      "Provider returned HTTP " + res.status + ". Check account permissions and content.",
    );
  const id = res.headers.get("x-restli-id");
  if (id) return { id };
  return await res.json();
}
