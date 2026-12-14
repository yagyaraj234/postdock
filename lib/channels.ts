export const channels = ["instagram", "linkedin", "telegram", "threads"] as const;
export type Channel = (typeof channels)[number];
export const names = {
  instagram: "Instagram",
  linkedin: "LinkedIn",
  telegram: "Telegram",
  threads: "Threads",
};
const limits = { instagram: 2200, linkedin: 3000, telegram: 4096, threads: 500 };
export const statuses = [
  "draft",
  "scheduled",
  "preparing",
  "sending",
  "published",
  "failed",
  "held",
  "cancelled",
] as const;
export const postKinds = ["text", "image", "video", "carousel"] as const;
export const kinds = [...postKinds, "reply", "private"] as const;
export const carouselLimit = 20;
export const instagramJpegLimit = 8_000_000;
export const publicReplyLimit = 10;
export function postLimit(channel: Channel, kind: (typeof kinds)[number]) {
  return channel === "telegram" && kind !== "text" ? 1024 : limits[channel];
}
export const plannerTabs = ["Upcoming", "Drafts", "Published", "Failed", "Cancelled"] as const;
