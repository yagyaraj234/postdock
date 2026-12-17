"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { FaqCommand, manageFaq } from "../lib/flow-faq";
import type { Account } from "../lib/schema";
import { faqAction } from "./faq-actions";

type Review = Extract<Awaited<ReturnType<typeof manageFaq>>, { documents: unknown }>;

function localTime(iso: string) {
  const date = new Date(iso);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function FlowFaq({ account }: { account: Account }) {
  const [review, setReview] = useState<Review>();
  const [edit, setEdit] = useState<Review["documents"][number]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const draft = edit?.faq?.draft;
  const accountId = account.id;

  async function run(command: Omit<FaqCommand, "accountId">) {
    setBusy(true);
    setMessage("");
    try {
      const result = await faqAction({ accountId, ...command });
      if ("error" in result) return setMessage(result.error);
      if (command.action === "preview") {
        if ("handoff" in result) return setMessage("Review in Instagram inbox · " + result.handoff);
        if ("answer" in result) return setMessage("Preview · " + result.answer);
      }
      const data = command.action === "list" ? result : await faqAction({ accountId, action: "list" });
      if ("error" in data) return setMessage(data.error);
      if ("documents" in data && data.documents) {
        setReview(data);
        setEdit(undefined);
      }
    } catch {
      setMessage("Change unconfirmed. Reopen to review.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog onOpenChange={open => { if (open) { setReview(undefined); run({ action: "list" }); } }}>
    <DialogTrigger asChild><Button variant="outline" disabled={busy}>FAQ answers</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-auto">
      <DialogTitle>FAQ answers · {account.name}</DialogTitle>
      <DialogDescription>Exact questions only, after active conversations and DM rules. Use verified public text in the chosen language. Set expiry before the earliest deadline. Delivery is simulation only.</DialogDescription>
      <p role="status" className="break-words">{busy ? "Updating…" : message}</p>
      {review && <fieldset className="grid min-w-0 gap-4" disabled={busy}>
        <form key={edit?.id ?? review.documents.length} className="grid gap-2" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          run({ action: "save", ...(edit ? { id: edit.id, revision: edit.revision } : { requestId: crypto.randomUUID() }),
            draft: {
              question: String(data.get("question")), source: String(data.get("source")),
              language: String(data.get("language")), tone: data.has("friendly") ? "friendly" : "direct",
              expiresAt: new Date(String(data.get("until"))).toISOString(),
            } });
        }}>
          <label>Exact question<Input required name="question" defaultValue={draft?.question} maxLength={100} /></label>
          <label>Public source excerpt<Textarea required name="source" defaultValue={draft?.source} maxLength={990} /></label>
          <label>Language<Input required name="language" defaultValue={draft?.language ?? "English"} maxLength={40} /></label>
          <label className="flex gap-2"><Switch name="friendly" defaultChecked={draft?.tone === "friendly"} />Friendly greeting 👋</label>
          <label>Valid until (local time)<Input type="datetime-local" name="until" required defaultValue={draft && localTime(draft.expiresAt)} /></label>
          <Button disabled={!account.connected}>Save FAQ draft</Button>
          {edit && <Button variant="outline" type="button" onClick={() => setEdit(undefined)}>Cancel edit</Button>}
        </form>
        <form className="grid gap-2" onSubmit={event => {
          event.preventDefault();
          run({ action: "preview", question: String(new FormData(event.currentTarget).get("question")) });
        }}>
          <label>Preview question<Input required name="question" maxLength={1000} /></label>
          <Button variant="outline">Preview approved answer</Button>
        </form>
        {review.documents.map(({ id, revision, enabled, faq, uses, answer }) => {
          if (!faq) return null;
          const { draft, approved } = faq;
          return <section key={id} className="grid gap-2 border-t pt-3 break-words">
            <strong>{draft.question} · revision {revision}</strong>
            <p>Proposed answer · {answer}</p>
            <p>{draft.language} · {draft.tone} · until {new Date(draft.expiresAt).toLocaleString()}</p>
            <p>{uses} starts across all versions</p>
            {approved && <p>{enabled ? "Approved" : "Paused"} · {approved.question} · {approved.source} · {approved.language} · {approved.tone} · until {new Date(approved.expiresAt).toLocaleString()}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!!edit} onClick={() => setEdit(review.documents.find(d => d.id === id))}>Edit FAQ</Button>
              <Button disabled={!!edit || !review.simulated || !account.connected} onClick={() => run({ action: "approve", id, revision })}>Approve for simulation</Button>
              {approved && <Button variant="outline" disabled={!!edit || (!enabled && (!review.simulated || !account.connected))}
                onClick={() => run({ action: enabled ? "pause" : "resume", id, revision })}>{enabled ? "Pause FAQ" : "Resume FAQ"}</Button>}
            </div>
          </section>;
        })}
        <section className="space-y-1 border-t pt-3">
          <strong>Unanswered · review in Instagram inbox</strong>
          <p>Latest 100 in 24 hours. Find the original by time and topic. No message text is saved.</p>
          {review.unanswered.map(({ at, topic, reason }, i) => <p key={i}>{at.toLocaleString()} · {topic} · {reason}</p>)}
        </section>
      </fieldset>}
    </DialogContent>
  </Dialog>;
}
