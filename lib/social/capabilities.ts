import { postLimit, type Channel, type postKinds } from "../channels";

type Kind = typeof postKinds[number];
const formats: Partial<Record<Channel, readonly Kind[]>> = {
  youtube: ["video"],
  reddit: ["text"],
  bluesky: ["text", "image", "carousel"],
  x: ["text", "image", "video", "carousel"],
};

export function socialFormats(channel: Channel) {
  return formats[channel];
}

export function socialCapabilities(channel: Channel, connected: boolean, expiresAt: Date | string | null, grantedScope?: string | null) {
  const formats = socialFormats(channel);
  if (!formats) return;
  const expired = expiresAt && +new Date(expiresAt) <= Date.now();
  const granted = grantedScope?.split(/[ ,]+/);
  const available = (reason: string, xScope: string, redditScope: string) => {
    const required = channel === "x" ? xScope : channel === "reddit" ? redditScope :
      channel === "youtube" ? "https://www.googleapis.com/auth/youtube.force-ssl" : undefined;
    if (!connected || expired) return { status: "access-blocked" as const, reason: "Reconnect this account to use this operation." };
    if (!granted || !required) return { status: "unverified" as const, reason: "Account permissions have not been verified. " + reason };
    if (!granted.includes(required))
      return { status: "access-blocked" as const, reason: "Reconnect and grant " + required + "." };
    return { status: "supported" as const, reason };
  };
  const unsupported = (reason: string) => ({ status: "unsupported" as const, reason });
  return {
    formats,
    bodyLimit: postLimit(channel, formats[0]),
    operations: {
      publishing: available("Requires posting permission and available provider quota.", "tweet.write", "submit"),
      metrics: available("Shows metrics returned by the provider for this post.", "tweet.read", "read"),
      comments: available("Requires access to read the conversation.", "tweet.read", "read"),
      publicReplies: available("Requires write permission and an open conversation.", "tweet.write", "submit"),
      directMessages: channel === "x" || channel === "bluesky"
        ? available("Requires messaging permission and an eligible recipient who accepts messages.", "dm.write", "")
        : unsupported(channel === "youtube" ? "YouTube has no creator-to-viewer messaging API." : "Postdock does not send direct messages on this channel."),
      rules: channel === "x"
        ? unsupported("Postdock does not run automatic replies on X.")
        : available("One opt-in exact keyword public reply rule per published post.", "", "submit"),
    },
  };
}
