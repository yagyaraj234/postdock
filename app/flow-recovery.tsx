"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FlowMessagePreview } from "./flow-message-preview";
import type { StoredFlow } from "../lib/flow-store";
import type { recoverComments } from "../lib/flow-recovery";
import { manageFlow } from "./flow-actions";

export function FlowRecovery({ item, profile }: { item: StoredFlow; profile: string }) {
  const { accountId, id, revision, active, name } = item;
  const fixed = active?.scope.type === "media" ? active.scope.mediaId : "";
  const [mediaId, setMediaId] = useState(fixed);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof recoverComments>>>();
  const [notice, setNotice] = useState("");
  if (!active || !item.enabled || !["media", "profile", "attachment", "next"].includes(active.scope.type)) return null;
  const opener = active.nodes.find(node => node.id === active.entry);

  async function review(confirmation?: string) {
    setBusy(true);
    setNotice("");
    setPreview(undefined);
    try {
      const result = await manageFlow({
        accountId, id, revision, mediaId, confirmation, action: confirmation ? "recover_misses" : "preview_misses",
      });
      if ("error" in result) return setNotice(result.error);
      if ("recovery" in result && result.recovery) {
        if (confirmation) setNotice(`Queued ${result.recovery.queued.length} of ${preview?.eligible.length} reviewed comments.`);
        else setPreview(result.recovery);
      }
    } catch {
      setNotice("Request unconfirmed. Check deliveries before reviewing again.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={value => {
    if (busy) return;
    setOpen(value);
    setPreview(undefined);
    setNotice("");
  }}>
    <Button variant="outline" aria-label={"Missed comments for " + name} onClick={() => setOpen(true)}>Missed comments</Button>
    <DialogContent className="max-h-[90dvh] overflow-auto wrap-anywhere">
      <DialogTitle>Missed comments · {name}</DialogTitle>
      <DialogDescription>{profile} · revision {revision} · simulated deliveries only</DialogDescription>
      <p>Review one post from the latest 250 signed comments on this profile. Comments expire after seven days.</p>
      <label>Post media ID<Input disabled={busy} inputMode="numeric" readOnly={!!fixed} value={mediaId}
        onChange={e => { setMediaId(e.target.value); setPreview(undefined); setNotice(""); }} /></label>
      {opener?.type === "message" && <FlowMessagePreview node={opener} profile={profile} />}
      {active.publicReplies?.map((text, i) => <p key={i}>Public · {text}</p>)}
      <Button variant="outline" disabled={busy || !/^\d+$/.test(mediaId)} onClick={() => review()}>Preview misses</Button>
      {preview && <>
        <p role="status">Eligible comments · {preview.eligible.join(", ") || "None"}</p>
        {Object.entries(preview.excluded).map(([reason, count]) =>
          <p key={reason}>Excluded · {reason.replaceAll("_", " ")} · {count}</p>)}
        {!!preview.suggestedKeywords.length &&
          <p>Consider these keywords in Edit · {preview.suggestedKeywords.join(", ")}. Review and publish changes separately.</p>}
        {preview.confirmation && <>
          <p>Confirm within ten minutes. Only reviewed comments still eligible will be queued.</p>
          <Button disabled={busy} onClick={() => review(preview.confirmation)}>
            Confirm {preview.eligible.length} {preview.eligible.length === 1 ? "rerun" : "reruns"}
          </Button>
        </>}
      </>}
      {notice && <p role="status">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
