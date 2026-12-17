"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { audienceFields, type Question } from "../lib/flow";
import type { reviewAnswers } from "../lib/flow-audience";
import type { Account } from "../lib/schema";
import { FormExports } from "./flow-exports";
import { audienceAction } from "./audience-actions";

export function AudienceField({ field, change }: { field: Question["field"]; change: (field: Question["field"]) => void }) {
  return <Select value={field} onValueChange={value => change(audienceFields.parse(value))}>
    <SelectTrigger aria-label="Audience field"><SelectValue /></SelectTrigger>
    <SelectContent>{audienceFields.options.map(f => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
  </Select>;
}

export function PrivateAudience({ account }: { account: Account }) {
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<Question["field"]>("city");
  const [filter, setFilter] = useState("");
  const [name, setName] = useState("");
  const [segments, setSegments] = useState<{ id: string; name: string; field: string }[]>([]);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof reviewAnswers>>>([]);
  const [erase, setErase] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const accountId = account.id;
  function clear() {
    setRows([]);
    setErase("");
    setNotice("");
  }

  async function execute(action: "review" | "list" | "save" | "count" | "erase" | "export", segmentId?: string) {
    setBusy(true);
    clear();
    try {
      const result = await audienceAction({ accountId, ...(
        action === "erase" ? { action, reference: erase } :
        action === "count" || action === "list" ? { action, segmentId } :
        { action: action === "save" ? "save" : "review", field, value: filter.trim() || undefined, name: action === "save" ? name : undefined }
      ) });
      if ("error" in result) setNotice(result.error ?? "Unable to confirm.");
      else if ("segments" in result && result.segments) setSegments(result.segments);
      else if ("count" in result) setNotice(result.count + " matching contacts");
      else if ("segmentId" in result) {
        setName("");
        await execute("list");
      } else if ("erased" in result) setNotice("Contact erased and opted out.");
      else if ("rows" in result) {
        if (action === "export") {
          const data = (items: typeof rows) => JSON.stringify(items.map(row => ({ [field]: row.value })));
          if (data(rows) !== data(result.rows)) return setNotice("Answers changed. Review again.");
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([data(rows)], { type: "application/json" }));
          link.download = "audience-" + field + ".json";
          link.click();
          URL.revokeObjectURL(link.href);
        }
        setRows(result.rows);
        setNotice(result.rows.length + " matching contacts");
      }
    } catch {
      setNotice("Unable to confirm. Review again.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Button variant="outline" onClick={() => { setOpen(true); void execute("list"); }}>Private audience</Button>
    <Dialog open={open} onOpenChange={next => { if (!busy) { clear(); setOpen(next); } }}>
      <DialogContent className="max-h-[90dvh] overflow-auto">
        <DialogTitle>Private audience · {account.name}</DialogTitle>
        <DialogDescription>Only consented answers from this profile appear here. Answers expire after 30 days.</DialogDescription>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
          <AudienceField field={field} change={f => { clear(); setField(f); setFilter(""); }} />
          {field !== "email" && field !== "phone" && <label>Exact choice (optional)
            <Input value={filter} maxLength={40} onChange={e => { clear(); setFilter(e.target.value); }} />
          </label>}
          <div className="flex gap-2">
            <Input aria-label="Segment name" placeholder="Segment name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
            <Button variant="outline" disabled={!name.trim()} onClick={() => execute("save")}>Save segment</Button>
          </div>
          {segments.map(s => <Button key={s.id} variant="outline" onClick={() => execute("count", s.id)}>
            Count {s.name} · {s.field}
          </Button>)}
          <Button onClick={() => execute("review")}>Review answers</Button>
          <p role="status">{notice}</p>
          {!!rows.length && <Button variant="outline" onClick={() => execute("export")}>Export {field}</Button>}
          {rows.map(row => <div className="grid gap-1 border-t pt-2 break-all" key={row.reference}
            role="group" aria-label={row.label}>
            <small>{row.label}</small>
            <strong>{row.value}</strong>
            <small>{row.purpose} · Expires {row.expiresAt.toLocaleDateString()}</small>
            {erase === row.reference ? <>
              <strong>Erase {row.label}?</strong>
              <p>This permanently erases all this contact’s answers for this profile and stops automated conversations.</p>
              <Button variant="destructive" onClick={() => execute("erase")}>Erase and opt out</Button>
              <Button variant="outline" onClick={() => setErase("")}>Cancel</Button>
            </> : <Button variant="outline" onClick={() => setErase(row.reference)}>Erase contact</Button>}
          </div>)}
        </fieldset>
        {open && <FormExports accountId={accountId} field={field} rows={rows} />}
      </DialogContent>
    </Dialog>
  </>;
}
