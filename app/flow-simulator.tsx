"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Flow } from "../lib/flow";
import type { Scenario } from "../lib/flow-simulation";
import { simulateDraft } from "./simulate-flow";

type Events = NonNullable<Scenario["events"]>;
type Result = Awaited<ReturnType<typeof simulateDraft>>;

export default function FlowSimulator({ flow, flowId }: { flow: Flow; flowId?: string }) {
  const [mediaId, setMediaId] = useState<string>();
  const [comment, setComment] = useState("");
  const [minute, setMinute] = useState("");
  const [sampleKey, setSampleKey] = useState("");
  const [answers, setAnswers] = useState<NonNullable<Scenario["answers"]>>([]);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ flow: Flow; events: Events; result: Result }>();
  const current = last?.flow === flow ? last : undefined;
  const result = current?.result;
  const ad = flow.scope.type === "ad" ? flow.scope : undefined;
  const conditions = flow.nodes.filter(n => n.type === "condition");
  const question = result && "pendingQuestionId" in result ? flow.nodes.find(n => n.id === result.pendingQuestionId) : undefined;
  const choices = question?.type === "question" && conditions.some(c => c.field === question.field) ? question.choices : undefined;
  const story = flow.scope.type === "story" ? flow.scope : undefined;
  const dm = flow.scope.type === "dm" ? "DM" : flow.scope.type === "share" ? "share" : undefined;
  const media = mediaId ?? story?.storyId ?? (flow.scope.type === "media" || flow.scope.type === "share" ? flow.scope.mediaId : "");

  async function run(event?: Events[number]) {
    if (!event) setMinute("");
    const events = event ? [...(current?.events ?? []), { ...event, minute: minute ? Number(minute) : undefined }] : [];
    setBusy(true);
    try {
      const result = await simulateDraft(flow, { mediaId: ad || dm === "DM" ? undefined : media || undefined, comment, events,
        sampleKey: sampleKey || undefined, answers }, flowId);
      setLast({ flow, events, result });
    } catch {
      setLast({ flow, events, result: { error: "Could not simulate. Try again." } });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Conversation simulator" className="grid min-w-0 gap-2 rounded-lg border p-3 text-sm">
      <h3 className="font-medium">Conversation simulator</h3>
      <p className="text-muted-foreground">Compare this draft as the newest rule with active offers. No messages are sent.</p>
      <fieldset disabled={busy} className="grid min-w-0 gap-2 sm:grid-cols-2">
        {!ad && dm !== "DM" && story?.event !== "mention" && <label>{story ? "Sample Story ID" : "Sample media ID"}
          <Input inputMode="numeric" maxLength={100} value={media}
            placeholder={flow.scope.type === "permalink" ? "Use post link" : undefined}
            onChange={e => { setMediaId(e.target.value); setLast(undefined); }} />
        </label>}
        <label>{ad ? "Sample ad " + ad.event : dm ? "Sample " + dm : story ? "Sample Story " + story.event : "Sample comment"}
          <Input maxLength={2200} value={comment}
            onChange={e => { setComment(e.target.value); setLast(undefined); }} />
        </label>
        {flow.nodes.some(n => n.type === "split") && <label>Sample participant key
          <Input placeholder="sample" value={sampleKey} maxLength={100}
            onChange={e => { setSampleKey(e.target.value); setLast(undefined); }} />
        </label>}
        {conditions.filter((n, i) => conditions.findIndex(c => c.field === n.field && c.purpose === n.purpose) === i)
          .map(({ field, purpose }) => <label key={field + ":" + purpose}>Sample {field} for {purpose}
            <Input maxLength={40} placeholder="Leave blank for absent"
              value={answers.find(a => a.field === field && a.purpose === purpose)?.value ?? ""}
              onChange={e => {
                const value = e.target.value;
                const other = answers.filter(a => a.field !== field);
                setAnswers(value ? [...other, { field, purpose, value }] : other);
                setLast(undefined);
              }} />
          </label>)}
        {!!conditions.length && <small>Use synthetic choices only. A known choice skips its matching question.</small>}
      </fieldset>
      <Button type="button" variant="outline" disabled={busy} onClick={() => run()}>{ad ? "Simulate ad" : dm ? "Simulate " + dm : story ? "Simulate Story" : "Simulate comment"}</Button>
      <div aria-live="polite" className="min-w-0 break-words">
        {result && ("error" in result ? <p role="alert">{result.error}</p> : <>
          <p className="font-medium">{result.winner
            ? "Winner · " + result.winner.id + " (" + result.winner.scope + ")"
            : "No matching rule"}</p>
          {result.winner && <p>{result.winner.reason}</p>}
          {result.skipped.map(s => <p key={s.id} className="text-muted-foreground">{s.id} · {s.reason}</p>)}
          <ol className="divide-y">
            {result.steps.map((s, i) => <li key={i} className="py-2">
              <span className="text-xs text-muted-foreground">{s.minute}m · {s.nodeId} · {s.type}</span>
              {s.note && <p className="text-muted-foreground">{s.note}</p>}
              <p className="whitespace-pre-wrap">{s.text}</p>
            </li>)}
          </ol>
        </>)}
      </div>
      {result && !("error" in result) && result.winner && result.steps.at(-1)?.type !== "expired" && (
        <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-2">
          <legend className="mb-2">Add a sample event</legend>
          <label className="w-full">{ad ? "Minute after ad " + ad.event : dm ? "Minute after " + dm : story ? "Minute after Story event" : "Minute after comment"}
            <Input type="number" min="0" placeholder="0" value={minute} onChange={e => setMinute(e.target.value)} />
          </label>
          {(["reply", "click", "expire"] as const).map(type =>
            <Button key={type} type="button" size="sm" variant="outline" onClick={() => run({ type })}>
              {type[0].toUpperCase() + type.slice(1)}
            </Button>)}
          {flow.nodes.some(n => n.type === "question") && <>
            {choices ? choices.map(choice =>
              <Button key={choice} type="button" size="sm" variant="outline" onClick={() => run({ type: "answered", choice })}>
                Answer · {choice}
              </Button>) :
              <Button type="button" size="sm" variant="outline" onClick={() => run({ type: "answered" })}>Answer question</Button>}
            <Button type="button" size="sm" variant="outline" onClick={() => run({ type: "skip" })}>Skip question</Button>
          </>}
          {(["yes", "no", "unknown"] as const).map(state =>
            <Button key={state} type="button" size="sm" variant="outline" onClick={() => run({ type: "follow", state })}>
              Follow · {state}
            </Button>)}
        </fieldset>
      )}
    </section>
  );
}
