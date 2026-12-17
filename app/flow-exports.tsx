"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Question } from "../lib/flow";
import type { manageExports } from "../lib/flow-exports";
import { exportAction } from "./export-actions";

const scenarios = { success: "Success", expired: "Expired connection", temporary: "Temporary error", persistent: "Persistent error" };

export function FormExports({ accountId, field, rows }: {
  accountId: string; field: Question["field"]; rows: { exportRef: string; label: string }[];
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof manageExports>>>();
  const [scenario, setScenario] = useState<keyof typeof scenarios>("success");
  const [kind, setKind] = useState<"sheet" | "webhook">("sheet");
  const [target, setTarget] = useState("");
  const [column, setColumn] = useState("");
  const [purpose, setPurpose] = useState("Form submission");
  const [mappingId, setMapping] = useState("");
  const [submissionId, setSubmission] = useState("");
  const [answer, setAnswer] = useState("");
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const mapping = data?.mappings.find(m => m.id === mappingId);

  function choose(id: string) {
    setMapping(id);
    setSubmission(crypto.randomUUID());
    setAnswer("");
    setConsent(false);
    setNotice("");
  }

  async function execute(input: Parameters<typeof exportAction>[0]) {
    setBusy(true);
    setNotice("");
    try {
      const result = await exportAction(input);
      if ("error" in result) return setNotice(result.error ?? "Unable to confirm.");
      setData(result);
      if (input.action === "approve" || !mappingId) choose(result.selected ?? result.mappings[0]?.id ?? "");
      setNotice(result.notice);
    } catch {
      setNotice("Unable to confirm. Retry with the same submission ID.");
    } finally {
      setBusy(false);
    }
  }
  return <fieldset disabled={busy} className="grid min-w-0 gap-2 border-t pt-3 text-sm">
    <Button variant="outline" onClick={() => execute({ accountId, action: "list" })}>Form exports</Button>
    {data && <>
      <p>Simulation only. Map the selected audience field ({field}) to one column. No messages are sent.</p>
      <Select value={kind} onValueChange={value => { setKind(value === "sheet" ? "sheet" : "webhook"); setTarget(""); }}>
        <SelectTrigger aria-label="Export destination"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="sheet">Google Sheets</SelectItem>
          <SelectItem value="webhook">HTTPS webhook</SelectItem>
        </SelectContent>
      </Select>
      {kind === "webhook" && <small>Approved endpoint · https://hooks.example.test/leads</small>}
      <label>{kind === "sheet" ? "Sheet name" : "Webhook URL"}<Input value={target} onChange={e => setTarget(e.target.value)} /></label>
      <label>Column name<Input value={column} onChange={e => setColumn(e.target.value)} /></label>
      <label>Export purpose<Input value={purpose} onChange={e => setPurpose(e.target.value)} /></label>
      <Button onClick={() => execute({ accountId, action: "approve", kind, target, field, column, purpose })}>Approve mapping</Button>
      {mapping && <>
        <Select value={mappingId} onValueChange={choose}>
          <SelectTrigger aria-label="Approved mapping"><SelectValue /></SelectTrigger>
          <SelectContent>{data.mappings.map(m => <SelectItem key={m.id} value={m.id}>{m.target} · {m.field} → {m.column}</SelectItem>)}</SelectContent>
        </Select>
        <p className="break-all">{mapping.purpose}</p>
        <label>Submission ID<Input value={submissionId} onChange={e => setSubmission(e.target.value)} /></label>
        <label>Form answer<Input value={answer} onChange={e => { setAnswer(e.target.value); setConsent(false); }} /></label>
        <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> Consent to export this {mapping.field} for this purpose</label>
        <Select value={scenario} onValueChange={value => setScenario(value as keyof typeof scenarios)}>
          <SelectTrigger aria-label="Simulate result"><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(scenarios).map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
        </Select>
        <Button onClick={() => execute({ accountId, action: "submit", mappingId, submissionId, answer, consent, scenario })}>Submit form</Button>
        {rows.map(row => <Button key={row.exportRef} variant="outline" onClick={() => execute({
          accountId, action: "lead", reference: row.exportRef, mappingId, submissionId, scenario,
        })}>Export {row.label}</Button>)}
        <Button variant="outline" onClick={() => choose(mappingId)}>New submission</Button>
      </>}
    </>}
    {data?.history.map(job => <div className="grid gap-1 break-all border-t pt-2" key={job.submissionId}>
      <small>{data.mappings.find(m => m.id === job.mappingId)?.target} · {job.submissionId} · Attempts {job.attempts}/3</small>
      <span>{job.status === "reconnect" ? "Reconnect required" : job.status === "retry" ? "Temporary error · retry scheduled" : job.status}</span>
      {job.status === "reconnect" && <Button onClick={() => execute({ accountId, action: "reconnect", submissionId: job.submissionId,
        revision: job.attempts })}>Reconnect and retry</Button>}
    </div>)}
    <p role="status" className="break-all">{notice}</p>
  </fieldset>;
}
