"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Account } from "../lib/schema";
import type { manageCampaign } from "../lib/flow-campaigns";
import { audienceAction } from "./audience-actions";
import { campaignAction } from "./campaign-actions";

export function FlowCampaigns({ account }: { account: Account }) {
  const accountId = account.id;
  const [segments, setSegments] = useState<{ id: string; name: string }[]>([]);
  const [segmentId, setSegment] = useState("");
  const [body, setBody] = useState("");
  const [time, setTime] = useState("");
  const [campaigns, setCampaigns] = useState<Awaited<ReturnType<typeof manageCampaign>>["campaigns"]>([]);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof manageCampaign>>["preview"]>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const included = preview?.contacts.filter(row => row.reason === "Included").length ?? 0;

  async function submit(action: "list" | "preview" | "schedule" | { id: string; revision: string }) {
    setBusy(true);
    setNotice("");
    setPreview(undefined);
    try {
      if (typeof action === "object") {
        const result = await campaignAction({ accountId, action: "cancel", id: action.id, revision: action.revision });
        if ("error" in result) setNotice(result.error);
        else setCampaigns(result.campaigns);
        return;
      }
      if (action === "list") {
        const result = await audienceAction({ accountId, action });
        if ("segments" in result && result.segments) setSegments(result.segments);
        else setNotice("Unable to load segments.");
        const history = await campaignAction({ accountId, action });
        if ("error" in history) setNotice(history.error);
        else setCampaigns(history.campaigns);
        return;
      }
      const data = { accountId, segmentId, body, scheduledAt: new Date(time).toISOString(), zone };
      const result = await campaignAction(action === "schedule"
        ? { action, ...data, id: preview!.id, revision: preview!.revision } : { action, ...data });
      if ("error" in result) setNotice(result.error);
      else if (result.campaigns) setCampaigns(result.campaigns);
      else setPreview(result.preview);
    } catch {
      setNotice("Change unconfirmed. Reopen to check.");
    } finally {
      setBusy(false);
    }
  }

  return <Dialog onOpenChange={open => { if (open) submit("list"); }}>
    <DialogTrigger asChild><Button variant="outline">Campaigns</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-auto wrap-anywhere">
      <DialogTitle>Campaigns · {account.name}</DialogTitle>
      <DialogDescription>Simulation only, up to 100 contacts. Approve each message separately. Opting out removes contacts from saved segments.</DialogDescription>
      <fieldset className="grid min-w-0 gap-3 text-sm" disabled={busy}>
        {!busy && !segments.length && <p>Save a segment in Private audience first.</p>}
        <Select value={segmentId} onValueChange={value => { setSegment(value); setPreview(undefined); }}>
          <SelectTrigger aria-label="Campaign segment"><SelectValue placeholder="Choose a segment" /></SelectTrigger>
          <SelectContent>{segments.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
        <label>Campaign message<Textarea maxLength={1000} value={body}
          onChange={e => { setBody(e.target.value); setPreview(undefined); }} /></label>
        <label>Send at · {zone}<Input type="datetime-local" step="1" value={time}
          onChange={e => { setTime(e.target.value); setPreview(undefined); }} /></label>
        <Button variant="outline" disabled={account.instagramCapabilities?.consent !== "Simulated" || !segmentId || !body.trim() || !time} onClick={() => submit("preview")}>Preview campaign</Button>
        {preview && <>
          <strong>{included} included · {preview.contacts.length - included} excluded</strong>
          <p className="whitespace-pre-wrap">{body.trim()}</p>
          <p>{new Date(time).toLocaleString()} · {zone}</p>
          {preview.contacts.map(row => <small key={row.label}>{row.label} · {row.reason}</small>)}
          {!!included && <Button onClick={() => submit("schedule")}>Approve and schedule</Button>}
        </>}
        <p role="status">{notice}</p>
        <Button variant="outline" onClick={() => submit("list")}>Refresh campaigns</Button>
        {campaigns?.map(row => <div key={row.id} className="grid gap-1 border-t pt-2">
          <strong>{row.body}</strong>
          <p>{segments.find(segment => segment.id === row.segmentId)?.name} · {row.scheduledAt?.toLocaleString(undefined, { timeZone: row.zone })} · {row.zone}</p>
          <p>{row.queued} queued · {row.delivered} delivered · {row.skipped} skipped · {row.failed} failed</p>
          {row.cancelled ? <small>Cancelled · Requests already sent may still complete.</small> :
            row.queued > 0 && <Button variant="outline" onClick={() => submit(row)}>Cancel campaign</Button>}
        </div>)}
      </fieldset>
    </DialogContent>
  </Dialog>;
}
