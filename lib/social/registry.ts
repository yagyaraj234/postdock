import { youtube } from "./youtube";
import { reddit } from "./reddit";
import { bluesky } from "./bluesky";
import { x } from "./x";
import type { SocialProvider } from "./types";

const providers = { youtube, reddit, bluesky, x };
export function socialProvider(channel: string): SocialProvider | undefined {
  return Object.hasOwn(providers, channel) ? providers[channel as keyof typeof providers] : undefined;
}
