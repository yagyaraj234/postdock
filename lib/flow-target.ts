import { recentMedia, verifyInstagramMedia } from "./accounts";
import { InputError } from "./security";

export function postPath(link: string) {
  return /^https:\/\/(?:www\.)?instagram\.com\/(p\/[\w-]+|reel\/[\w-]+)\/?(?:[?#].*)?$/.exec(link)?.[1];
}

export async function resolvePermalink(accountId: string, permalink: string) {
  const path = postPath(permalink);
  const media = path && (await recentMedia(accountId)).find(item => postPath(item.permalink) === path);
  if (!media || !/^\d{1,100}$/.test(media.id) || postPath(await verifyInstagramMedia(accountId, media.id)) !== path)
    throw new InputError("Could not verify permalink ownership. Choose a recent post from this profile or use its numeric ID.");
  return { type: "media" as const, mediaId: media.id };
}
