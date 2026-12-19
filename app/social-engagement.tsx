"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { dmSocialEngagement, readSocialEngagement, replySocialEngagement } from "./engagement-actions";

export function SocialEngagement({accountId, postId}: {accountId: string; postId: string}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof readSocialEngagement>>>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  async function load() {
    setBusy(true);
    setStatus("");
    try { setData(await readSocialEngagement(accountId, postId)); }
    catch { setStatus("Could not load engagement. Check account access and retry."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Post engagement">
    <Button type="button" variant="outline" disabled={busy} onClick={load}>{data ? "Refresh engagement" : "View engagement"}</Button>
    {data && <>
      <p>Updated {new Date(data.refreshedAt).toLocaleString()}</p>
      <dl>{Object.entries(data.metrics).map(([name,value]) =>
        <div key={name}><dt>{name}</dt><dd>{value == null ? "Unavailable" : String(value)}</dd></div>)}</dl>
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
    <p role="status">{status}</p>
  </section>;
}
