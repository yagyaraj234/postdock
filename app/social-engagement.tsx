"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { socialRuleAction, listSocialRulesAction, dmSocialEngagement, readSocialEngagement, replySocialEngagement } from "./engagement-actions";

const metrics = {
  youtube: [
    ["privacyStatus","Verified visibility","Audience setting currently reported by YouTube."],
    ["viewCount","Views","Video views counted by YouTube."],
    ["likeCount","Likes","Times people liked this video."],
    ["commentCount","Comments","Comments counted on this video."],
  ],
  reddit: [
    ["score","Score","Submission score reported by Reddit, based on votes."],
    ["comments","Comments","Comments counted on this submission."],
    ["moderation","Moderation status","Latest moderation state available for this submission."],
  ],
  bluesky: [
    ["likeCount","Likes","Times people liked this post."],
    ["repostCount","Reposts","Times this post was reposted."],
    ["replyCount","Replies","Replies counted on this post."],
    ["quoteCount","Quotes","Posts that quote this post."],
  ],
  x: [
    ["like_count","Likes","Times people liked this post."],
    ["retweet_count","Reposts","Times this post was reposted."],
    ["reply_count","Replies","Replies counted on this post."],
    ["quote_count","Quotes","Posts that quote this post."],
    ["bookmark_count","Bookmarks","Times this post was bookmarked."],
    ["impression_count","Impressions","Times X recorded this post being seen."],
  ],
};

export function SocialEngagement({accountId, postId, channel, autoLoad = false}: {accountId: string; postId: string; channel: keyof typeof metrics; autoLoad?: boolean}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof readSocialEngagement>>>();
  const [rule, setRule] = useState<Awaited<ReturnType<typeof listSocialRulesAction>>[number] | null>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function load() {
    setBusy(true);
    setStatus("");
    try { setData(await readSocialEngagement(accountId, postId)); }
    catch { setStatus("Could not load engagement. Check account access and retry."); }
    finally { setBusy(false); }
  }
  // Opened from a dialog the person asked for, so load straight away instead of asking twice.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoLoad) load(); }, []);
  return <section aria-label="Post engagement">
    <Button type="button" variant="outline" disabled={busy} onClick={load}>{data ? "Refresh engagement" : "View engagement"}</Button>
    {data && <>
      {data.warnings.map(message => <p key={message}>{message}</p>)}
      <p>Updated {new Date(data.refreshedAt).toLocaleString()}</p>
      <dl>{metrics[channel].map(([key, name, definition]) => {
        const result = data.metrics as Record<string, unknown> | null;
        const value = result?.[key];
        return <div key={key}><dt>{name}</dt><dd>{value == null ? "Unavailable" : String(value)}</dd><dd className="text-muted-foreground">{definition}</dd></div>;
      })}</dl>
      {!data.comments.length && <p>No comments returned.</p>}
      {data.comments.map(comment => <form key={comment.id} onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const text = String(new FormData(form).get("reply") ?? "").trim();
        if (!text || busy) return;
        setBusy(true);
        try {
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          const privateMessage = submitter instanceof HTMLButtonElement && submitter.value === "dm";
          const send = privateMessage ? dmSocialEngagement : replySocialEngagement;
          await send(accountId, postId, comment.id, text);
          form.reset();
          setStatus(privateMessage ? "Direct message sent." : "Reply sent.");
        } catch { setStatus("Could not confirm delivery. Check the conversation before retrying."); }
        finally { setBusy(false); }
      }}>
        <blockquote>{comment.text}</blockquote>
        <label>Message<Textarea required name="reply" /></label>
        <Button disabled={busy} type="submit">Reply publicly</Button>
        {comment.recipientId && <Button disabled={busy} type="submit" value="dm">Message comment author privately</Button>}
      </form>)}
    </>}
    {channel !== "x" && <Button variant="outline" type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      try { setRule((await listSocialRulesAction(accountId)).find(item => item.postId === postId) ?? null); }
      catch { setStatus("Could not load the reply rule."); }
      finally { setBusy(false); }
    }}>Manage reply rule</Button>}
    {rule !== undefined && <form key={rule?.postId ?? "new"} onSubmit={async event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      setBusy(true);
      try {
        await socialRuleAction(accountId, postId, String(fields.get("keyword")), String(fields.get("reply")), fields.has("enabled"));
        setRule(undefined);
        setStatus("Reply rule saved.");
      } catch { setStatus("Could not save the reply rule."); }
      finally { setBusy(false); }
    }}>
      <label>Exact comment keyword<input name="keyword" defaultValue={rule?.keyword} required /></label>
      <label>Automatic public reply<Textarea name="reply" defaultValue={rule?.reply} required /></label>
      <label><input type="checkbox" name="enabled" defaultChecked={rule?.enabled ?? false} /> Enable for this post</label>
      <Button type="submit" disabled={busy}>Save rule</Button>
    </form>}
    <p role="status">{status}</p>
  </section>;
}
