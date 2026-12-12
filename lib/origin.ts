export function appOrigin(base: string): URL | null {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (!/^[a-z0-9.-]+$|^\[[a-f0-9:]+\]$/i.test(url.hostname)) return null;
  if (url.origin !== base.replace(/\/$/, "")) return null;
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return url;
  return null;
}
