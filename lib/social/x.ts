export async function publishX(token: string, text: string, mediaIds: string[] = [], replyTo?: string) {
  const response = await fetch("https://api.x.com/2/tweets", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      ...(mediaIds.length > 0 && { media: { media_ids: mediaIds } }),
      ...(replyTo && { reply: { in_reply_to_tweet_id: replyTo } }),
    }),
  });
  if (!response.ok) throw new Error(`X publishing returned HTTP ${response.status}`);
  const { data } = await response.json();
  if (typeof data?.id !== "string" || !/^\d+$/.test(data.id)) throw new Error("X returned no publication receipt");
  return { id: data.id as string, url: `https://x.com/i/web/status/${data.id}` };
}
