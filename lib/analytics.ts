import { z } from "zod";
import { api, facebookGraph, type ProviderAccount } from "./providers";

const metrics = ["views", "reach", "likes", "shares", "saved"] as const;
const count = z.int().nonnegative();
const response = z.object({
  data: z.array(z.object({
    name: z.enum(metrics),
    values: z.array(z.object({ value: count })),
  })),
});

export async function instagramInsights({ token, graph, externalId }: ProviderAccount, mediaId: string) {
  const id = z.string().regex(/^\d{1,50}$/).parse(mediaId);
  const user = graph === facebookGraph ? externalId : "me";
  const [media, profile] = await Promise.all([
    api(graph + "/" + id + "/insights?metric=" + metrics.join(","), token)
      .then((result) => response.parse(result).data)
      .catch(() => null),
    api(graph + "/" + user + "?fields=followers_count", token)
      .then((result) => count.parse(result.followers_count))
      .catch(() => null),
  ]);
  const value = (name: (typeof metrics)[number]) =>
    media?.find((metric) => metric.name === name)?.values[0]?.value ?? null;
  return {
    Views: value("views"),
    Reach: value("reach"),
    Likes: value("likes"),
    Shares: value("shares"),
    Saves: value("saved"),
    Followers: profile,
    failed: media === null,
  };
}
