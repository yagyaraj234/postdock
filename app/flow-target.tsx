import { useEffect, useState } from "react";
import { Clapperboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { media } from "./actions";
import { AdTarget } from "./flow-ads";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StoryTarget } from "./flow-story";
import { postPath, type Flow } from "../lib/flow";

export function scopeLabel(scope: Flow["scope"]) {
  if (scope.type === "ad") return "Ad " + (scope.adId || "unselected") + " · " + scope.event;
  if (scope.type === "dm") return "Incoming DM";
  if (scope.type === "share") return "Shared post " + scope.mediaId;
  if (scope.type === "story") return scope.event === "mention" ? "Story mentions" :
    (scope.storyId ? "Story " + scope.storyId : "Any eligible Story") + " · " + scope.event;
  if (scope.type === "next") return "Next publication";
  if (scope.type === "media") return "Post " + scope.mediaId;
  if (scope.type === "permalink") return scope.permalink || "Choose a post";
  if (scope.type === "profile") return "All posts and Reels";
  return scope.type === "unset" ? "Choose a post" : "Upcoming post";
}

export function anyTriggerLabel(scope: Flow["scope"]) {
  return scope.type === "ad" ? "Any ad " + scope.event : scope.type === "dm" ? "Any DM" :
    scope.type === "share" ? "Any share of this post" : scope.type === "story" ? "Any " + scope.event : "Any comment";
}

type Recent = Awaited<ReturnType<typeof media>>;
export type FlowPost = NonNullable<Recent["items"]>[number];

export function useFlowMedia({ accountId, scope }: Flow) {
  const [recent, setRecent] = useState<Recent>();
  const [requested, setRequested] = useState(false);
  const id = scope.type === "media" || scope.type === "share" ? scope.mediaId : "";
  const path = scope.type === "permalink" && postPath(scope.permalink);
  const loading = !recent && !!(requested || id || path);
  useEffect(() => {
    if (!loading) return;
    let cancelled = false;
    media(accountId, true).then(result => {
      if (!cancelled) setRecent(result);
    }).catch(() => {
      if (!cancelled) setRecent({ error: "Could not load posts. Retry or enter a post ID." });
    });
    return () => { cancelled = true; };
  }, [accountId, loading]);
  const post = recent?.items?.find(item => path ? postPath(item.permalink) === path : item.id === id);
  return { post, recent, loading, browse() { setRequested(true); setRecent(undefined); } };
}

export function PostCover({ post, decorative, className = "max-h-56 w-full rounded-xl bg-muted object-contain" }: {
  post?: FlowPost; decorative?: boolean; className?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const src = post?.thumbnail;
  if (!post || !src?.startsWith("https://") || failed === src) return null;
  return <img src={src} alt={decorative ? "" : post.permalink.includes("/reel/") ? "Reel cover" : "Post image"}
    referrerPolicy="no-referrer" draggable={false} className={className} onError={() => setFailed(src)} />;
}

type FlowMedia = ReturnType<typeof useFlowMedia>;

function PostTarget({ library: { recent, loading, browse }, id, select }: {
  library: FlowMedia; id: string; select: (id: string) => void;
}) {
  return <>
    {recent?.items?.length ? (
      <Select value={recent.items.some(item => item.id === id) ? id : ""} onValueChange={select}>
        <SelectTrigger aria-label="Recent Instagram media" className="w-full min-w-0 [&_[data-slot=select-value]]:truncate">
          <SelectValue placeholder="Choose a recent post or Reel" />
        </SelectTrigger>
        <SelectContent position="popper" className="w-(--radix-select-trigger-width)">
          {recent.items.map(item => (
            <SelectItem key={item.id} value={item.id}>
              <PostCover decorative post={item} className="size-7 rounded object-cover" />
              <span className="line-clamp-2 wrap-anywhere">
                {item.permalink.includes("/reel/") ? "Reel" : "Post"} · {item.caption?.slice(0, 55) || new Date(item.timestamp).toLocaleDateString()} · {item.id}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <Button type="button" variant="outline" disabled={loading} onClick={browse}>
        <Clapperboard /> {loading ? "Loading…" : "Browse recent posts and Reels"}
      </Button>
    )}
    {recent?.error && <small role="alert">{recent.error}</small>}
    {recent?.items?.length === 0 && <small>No recent posts or Reels found.</small>}
    <label>Post ID
      <Input id="flow-media" inputMode="numeric" maxLength={100} value={id} onChange={e => select(e.target.value)} />
    </label>
  </>;
}

export function FlowTarget({ flow, update, library }: { flow: Flow; update: (flow: Flow) => void; library: FlowMedia }) {
  const { scope, trigger } = flow;
  const label = scope.type === "ad" ? "Ad trigger" : scope.type === "dm" ? "DM trigger" : scope.type === "share" ? "Share trigger" : scope.type === "story" ? "Story trigger" : "Comment trigger";
  return (
    <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
      <div className="grid min-w-0 content-start gap-2">
        Target scope
        <Select value={scope.type === "unset" ? "media" : scope.type}
          onValueChange={v => update({ ...flow, scope: v === "ad" ? { type: v, event: "comment", adId: "" } :
            v === "story" ? { type: v, event: "reply" } :
            v === "dm" ? { type: v } : v === "share" ? { type: v, mediaId: "" } :
            v === "permalink" ? { type: v, permalink: "" } :
            v === "profile" || v === "attachment" || v === "next" ? { type: v } : { type: "unset" } })}>
          {/* Anchor focus before the portal opens after Publish re-enables the dialog. */}
          <SelectTrigger className="w-full" aria-label="Target scope"
            onPointerDownCapture={e => { if (e.pointerType === "mouse" && e.button === 0) e.currentTarget.focus(); }}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="media">One post or Reel</SelectItem>
            <SelectItem value="attachment">Upcoming post</SelectItem>
            <SelectItem value="next">Next publication</SelectItem>
            <SelectItem value="permalink">Instagram permalink</SelectItem>
            <SelectItem value="dm">Incoming DM</SelectItem>
            <SelectItem value="share">Shared post or Reel</SelectItem>
            <SelectItem value="ad">Instagram ad</SelectItem>
            <SelectItem value="story">Instagram Story</SelectItem>
            <SelectItem value="profile">All posts and Reels</SelectItem>
          </SelectContent>
        </Select>
        {scope.type === "ad" ? <AdTarget key={flow.accountId} flow={flow} scope={scope} update={update} /> :
          scope.type === "story" ? <StoryTarget accountId={flow.accountId} scope={scope}
          update={scope => update({ ...flow, scope })} /> :
          scope.type === "dm" ? <>
            <small>Simulation only. Waiting conversations and keywords take priority over a catch-all.</small>
            {trigger.type === "any_comment" && <>
              <label>Catch-all cooldown in seconds
                <Input type="number" id="flow-cooldown" min={1} max={86400} value={scope.cooldownSeconds ?? 86400}
                  onChange={e => update({ ...flow, scope: { ...scope, cooldownSeconds: Number(e.target.value) } })} />
              </label>
              <small>Wait 1 to 86400 seconds per person on this profile. Account pacing still applies.</small>
            </>}
          </> :
          scope.type === "share" ? <>
            <label>Shared post ID
              <Input id="flow-media" inputMode="numeric" maxLength={100} value={scope.mediaId}
                onChange={e => update({ ...flow, scope: { ...scope, mediaId: e.target.value } })} />
            </label>
            <small>Simulation only. Choose your own post or Reel shared directly to this profile.</small>
          </> :
          scope.type === "profile" ? <small>Every post and Reel on this profile can start the flow.</small> :
          scope.type === "attachment" ? <small>Attach this version in Planner or Bulk schedule. Replies start after publication.</small> :
          scope.type === "next" ? <small>Bind once to the next confirmed Postdock publication on this profile.
            Skip posts with attached replies. Publishing a new version starts a new wait.</small> :
          scope.type === "permalink" ? <>
            <label>Post or Reel link
              <Input id="flow-media" type="url" maxLength={2048} value={scope.permalink}
                onChange={e => update({ ...flow, scope: { ...scope, permalink: e.target.value } })} />
            </label>
            <small>Choose one of the last 25 published posts on this profile.</small>
          </> :
          <PostTarget library={library} id={scope.type === "media" ? scope.mediaId : ""}
            select={mediaId => update({ ...flow, scope: mediaId ? { type: "media", mediaId } : { type: "unset" } })} />}
        <PostCover post={library.post} />
      </div>
      <div className="grid min-w-0 content-start gap-2">
        {label}
        <Select value={trigger.type} onValueChange={v => update({
          ...flow, trigger: v === "keywords" ? { type: "keywords", keywords: [], exclusions: trigger.exclusions }
            : { type: "any_comment", exclusions: trigger.exclusions },
        })}>
          <SelectTrigger id="flow-trigger" className="w-full" aria-label={label}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any_comment">{anyTriggerLabel(scope)}</SelectItem>
            <SelectItem value="keywords">Keywords</SelectItem>
          </SelectContent>
        </Select>
        {trigger.type === "keywords" && <>
          <label>Keywords
            <Textarea id="flow-keywords" aria-label="Keywords" value={trigger.keywords.join("\n")}
              onChange={e => update({ ...flow, trigger: { ...trigger, keywords: e.target.value.split("\n") } })} />
          </label>
          <small>Up to 20 keywords, one per line, 100 characters each. Case insensitive.</small>
          <Select value={trigger.match ?? "substring"} onValueChange={v => update({
            ...flow, trigger: { ...trigger, match: v === "whole_word" ? "whole_word" : "substring" },
          })}>
            <SelectTrigger className="w-full" aria-label="Keyword matching"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="substring">Any part of the text</SelectItem>
              <SelectItem value="whole_word">Whole word</SelectItem>
            </SelectContent>
          </Select>
          <label className="flex items-center gap-2">
            <Switch checked={!!trigger.allowTypos} onCheckedChange={allowTypos =>
              update({ ...flow, trigger: { ...trigger, allowTypos } })} />
            Allow typos
          </label>
          <small>Allow one edit or swapped pair in a single word of at least three characters.</small>
        </>}
        <label>Excluded phrases
          <Textarea id="flow-exclusions" value={trigger.exclusions?.join("\n") ?? ""}
            onChange={e => update({ ...flow, trigger: { ...trigger,
              exclusions: e.target.value ? e.target.value.split("\n") : undefined } })} />
        </label>
        <small>Checked first, anywhere in the text. Up to 20 phrases, one per line.</small>
      </div>
    </div>
  );
}
