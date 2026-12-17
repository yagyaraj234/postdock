"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Account } from "../lib/schema";
import type { managePacing } from "../lib/flow-pacing";
import type { Pacing } from "../lib/flow-store";
import { manageFlow } from "./flow-actions";

const fields = [
  ["hourlyLimit", "All replies per hour", 100000],
  ["publicHourlyLimit", "Public replies per hour", 100000],
  ["delaySeconds", "Seconds between replies", 86400],
  ["cooldownSeconds", "Cooldown per person in seconds", 86400],
] as const;

export function FlowPacing({ account }: { account: Account }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof managePacing>>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const queue = data?.queue;
  async function load(pacing?: Pacing) {
    setBusy(true);
    setMessage("");
    try {
      const result = await manageFlow({
        accountId: account.id, action: pacing ? "setPacing" : "pacing",
        ...(pacing && { revision: data?.pacing.revision, pacing }),
      });
      if ("error" in result) return setMessage(result.error);
      if (result.pacing) {
        setData(result);
        if (pacing) setMessage("Saved · revision " + result.pacing.revision);
      }
    } catch {
      setMessage("Unable to confirm settings. Reopen to check.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog onOpenChange={open => { if (open) { setData(undefined); load(); } }}>
    <DialogTrigger asChild><Button disabled={!account.connected || busy} variant="outline">Reply pacing</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-auto">
      <DialogTitle>Reply pacing · {account.name}</DialogTitle>
      <DialogDescription>Limits apply to all automated replies on this profile. Zero turns a limit off.</DialogDescription>
      {queue && <div className="space-y-1">
        <strong>{queue.queued} queued · {queue.due} due · {queue.expired} expired · {queue.failed} failed</strong>
        {queue.nextDue && <p>Next due {queue.nextDue.toLocaleString()}</p>}
        <p>Waiting for hourly capacity {queue.reasons.hourly} · public cap {queue.reasons.public} · delay {queue.reasons.delay} · cooldown {queue.reasons.cooldown} · retry {queue.reasons.retry}</p>
        {queue.failed > 0 && <p>{queue.reasons.uncertain} uncertain · {queue.reasons.rejected} rejected · {queue.reasons.preparation} preparation failures. Review in Planner.</p>}
      </div>}
      {data && <form key={data.pacing.revision} onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        load({
          hourlyLimit: Number(form.get("hourlyLimit")), publicHourlyLimit: Number(form.get("publicHourlyLimit")),
          delaySeconds: Number(form.get("delaySeconds")), cooldownSeconds: Number(form.get("cooldownSeconds")),
          markRead: form.has("markRead"),
        });
      }}>
        <fieldset disabled={busy} className="grid gap-3">
          {fields.map(([key, label, max]) => <label key={key}>{label}
            <Input type="number" min={0} max={max} required name={key} defaultValue={data.pacing[key]} />
          </label>)}
          <label className="flex items-center gap-2">
            <Switch name="markRead" disabled={!data.readSupported} defaultChecked={data.readSupported && data.pacing.markRead} />
            Mark handled chats as read · {data.readSupported ? "Simulation only" : "Unavailable"}
          </label>
          <Button>Save pacing</Button>
        </fieldset>
      </form>}
      <p role="status">{busy ? "Updating…" : message}</p>
    </DialogContent>
  </Dialog>;
}
