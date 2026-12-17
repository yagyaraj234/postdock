"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { VariationEditor } from "./flow-variation";
import { RichMessage } from "./flow-rich";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { personalize } from "../lib/flow-variation";
import { variants, questionPrompt, flowSchema, inboxTarget, nextNode, postPath, renderMessage, sampleFlow, validateFlow, validFlowLink, type Flow } from "../lib/flow";
import type { StoredFlow } from "../lib/flow-store";
import type { Account } from "../lib/schema";
import { publicReplyLimit } from "../lib/channels";
import { FlowTarget, scopeLabel } from "./flow-target";
import { branchLabel } from "./flow-branches";
import { FlowPublic } from "./flow-public";
import { manageFlow } from "./flow-actions";

const FlowSimulator = dynamic(() => import("./flow-simulator"));
const FlowCanvas = dynamic(() => import("./flow-canvas"));

function PhonePreview({ account, flow }: { account: Account; flow: Flow }) {
  const path: Flow["nodes"] = [];
  let step = flow.nodes.find(n => n.id === flow.entry);
  while (step && !path.includes(step) && step.type !== "end") {
    path.push(step);
    step = nextNode(flow, step.id, step.type === "wait" ? "reply" : step.type === "follow" ? "yes" : step.type === "question" ? "answered" : "next");
  }
  const [opening, ...continuation] = path.map(n => n.type === "message" ?
    <p key={n.id} className="mr-3 rounded-2xl rounded-bl-sm bg-muted px-3 py-2 whitespace-pre-wrap">
      {variants(n).map((text, i) => <span key={i} className="block">
        {n.alternate && (i ? "B · " : "A · ")}{renderMessage({ ...n, text: personalize(text, account.name) })}
      </span>)}
    </p> :
    n.type === "condition" || n.type === "split" || n.type === "delay" ?
      <small key={n.id}>{branchLabel(n)}{n.type !== "delay" && " · See simulator for path"}</small> :
    n.type === "question" ? <p key={n.id} className="rounded-xl bg-muted p-2">{questionPrompt(n)}</p> :
    <small className="text-right" key={n.id}>{n.type === "wait" ? "Recipient replies" : "Verified follower"}</small>);
  return (
    <section aria-label="Phone preview"
      className="mx-auto grid w-full max-w-72 min-w-0 gap-3 self-start rounded-[2rem] border-4 border-foreground/80 p-4 wrap-anywhere lg:sticky lg:top-0">
      <h3 className="border-b pb-2 text-center font-medium">{account.name}
        <small className="block">{scopeLabel(flow.scope)}</small>
      </h3>
      {opening}
      {!!flow.publicReplies?.length && <small>
        {flow.publicReplies.length > 1 ? "One possible public reply" : "Public reply"} · {flow.publicReplies[0]}
      </small>}
      {continuation}
    </section>
  );
}

type Fields = { flow: Flow; update: (flow: Flow) => void };

function Reminders({ flow, update }: Fields) {
  if (!flow.nodes.some(n => n.type === "wait") && !flow.reminders) return null;
  const reminders = flow.reminders ?? {};
  return (
    <div className="grid gap-2 border-t pt-3">
      <h3 className="font-medium">Reminders</h3>
      <small>At most one per conversation after a qualifying reply. Choose a delay of 1–1439 minutes.</small>
      {(["incompleteFollow", "unclickedLink"] as const).map(key => {
        const follow = key === "incompleteFollow";
        const label = follow ? "Incomplete follow" : "Unclicked link";
        const item = reminders[key];
        if (!item && !flow.nodes.some(n => follow ? n.type === "follow" && n.strict : n.type === "message" && n.links?.length)) return null;
        const set = (next: typeof item) => update({ ...flow, reminders: { ...reminders, [key]: next } });
        return (
          <div key={key} className="grid gap-2">
            <label className="flex items-center gap-2">
              <Switch checked={!!item} onCheckedChange={on => set(on ? { delayMinutes: 30, text: "" } : undefined)} />
              {label} reminder
            </label>
            {item && <>
              <label>{label} delay in minutes
                <Input id={"delay-" + key} type="number" min={1} max={1439} value={item.delayMinutes || ""}
                  onChange={e => set({ ...item, delayMinutes: Number(e.target.value) })} />
              </label>
              <label>{label} reminder text
                <Textarea aria-label={label + " reminder text"} maxLength={1000} value={item.text}
                  onChange={e => set({ ...item, text: e.target.value })} />
              </label>
            </>}
          </div>
        );
      })}
    </div>
  );
}

function PublicReplies({ flow, update }: Fields) {
  const replies = flow.publicReplies ?? [];
  const set = (publicReplies: string[]) => update({ ...flow, publicReplies });
  return (
    <div className="grid gap-2">
      <h3 className="font-medium">Public replies · {replies.length}/{publicReplyLimit}</h3>
      {replies.map((reply, index) => (
        <div key={index} className="flex gap-2">
          <Textarea id={"reply-" + index} aria-label={"Public reply " + (index + 1)} value={reply} maxLength={1000}
            onChange={e => set(replies.map((r, i) => i === index ? e.target.value : r))} />
          <Button variant="ghost" aria-label={"Remove reply " + (index + 1)}
            onClick={() => set(replies.filter((_, i) => i !== index))}>Remove</Button>
        </div>
      ))}
      <Button variant="outline" className="justify-self-start" disabled={replies.length >= publicReplyLimit}
        onClick={() => set([...replies, ""])}>Add public reply</Button>
      <small>One variation per comment. Up to 1000 characters each.</small>
    </div>
  );
}

function Guided({ flow, update, showVisual }: Fields & { showVisual: () => void }) {
  const simple = flow.entry === "open" && flow.nodes.length === 3 && flow.edges.length === 2 &&
    nextNode(flow, "open", "next")?.id === "response" && nextNode(flow, "response", "reply")?.id === "offer" &&
    flow.nodes.some(n => n.id === "response" && n.type === "wait") &&
    flow.nodes.some(n => n.id === "offer" && n.type === "message");
  function addCheck() {
    update({
      ...flow,
      nodes: [...flow.nodes,
        { id: "follow", type: "follow", strict: true },
        { id: "prompt", type: "message", text: "Please follow this account, then reply to check again." },
        { id: "pending", type: "end" }],
      edges: [...flow.edges.map(edge => edge.from === "response" ? { ...edge, to: "follow" } : edge),
        { from: "follow", exit: "yes", to: "offer" },
        { from: "follow", exit: "no", to: "prompt" },
        { from: "follow", exit: "unknown", to: "pending" }],
    });
  }
  return (
    <>
      {simple ? <Button variant="outline" onClick={addCheck}>Require verified follow</Button> :
        (flow.nodes.length > 1 || flow.edges.length > 0) && <p>Custom paths are locked in Guided.
          <Button variant="link" onClick={showVisual}>Edit paths in Visual</Button>
        </p>}
      {flow.nodes.map(node => {
        if (node.type !== "message") return null;
        const label = node.id === flow.entry ? "Opening DM" : node.id === "offer" ? "Offer message" :
          node.id === "prompt" ? "Follow prompt" : node.id;
        const patch = (changes: Partial<typeof node>) =>
          update({ ...flow, nodes: flow.nodes.map(n => n === node ? { ...node, ...changes } : n) });
        const links = node.links ?? [];
        const prompt = flow.nodes.some(n => n.type === "follow" && n.strict && nextNode(flow, n.id, "no") === node);
        return (
          <fieldset key={node.id} className="grid min-w-0 gap-2">
            <label>{label}
              <Textarea id={"message-" + node.id} aria-label={label} value={node.text} maxLength={1000}
                onChange={e => patch({ text: e.target.value })} />
            </label>
            <small>{renderMessage(node).length}/1000 characters including links</small>
            <VariationEditor node={node} patch={patch} />
            {!prompt && node.id !== flow.entry && <RichMessage accountId={flow.accountId} node={node} patch={patch} />}
            {links.map((link, index) => (
              <div key={index} className="grid min-w-0 gap-2 sm:grid-cols-[1fr_2fr]">
                <label>Link {index + 1} label
                  <Input id={"label-" + node.id + "-" + index} aria-label={label + " link " + (index + 1) + " label"}
                    value={link.label} maxLength={80}
                    onChange={e => patch({ links: links.map(l => l === link ? { ...l, label: e.target.value } : l) })} />
                </label>
                <label>Link {index + 1} URL
                  <Input id={"url-" + node.id + "-" + index} aria-label={label + " link " + (index + 1) + " URL"}
                    value={link.url} maxLength={2048}
                    onChange={e => patch({ links: links.map(l => l === link ? { ...l, url: e.target.value } : l) })} />
                </label>
                <Button size="sm" variant="ghost" aria-label={label + " remove link " + (index + 1)}
                  onClick={() => patch({ links: links.filter(l => l !== link) })}>Remove link</Button>
              </div>
            ))}
            {!prompt && <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={links.length >= 3}
                onClick={() => patch({ links: [...links, { label: "", url: "" }] })}>Add link</Button>
              <small>{links.length}/3 links</small>
            </div>}
          </fieldset>
        );
      })}
    </>
  );
}

export function FlowEditor({ account, preset = "conversation", initial, onClose, onSaved }: {
  account: Account;
  initial?: StoredFlow;
  preset?: "conversation" | "direct";
  onClose: () => void;
  onSaved: (saved: StoredFlow) => void;
}) {
  const [visual, setVisual] = useState(false);
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [flow, update] = useState(() => initial?.draft ?? sampleFlow(account.id, preset));
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = flow !== saved?.draft || name !== saved?.name;
  const invalid = flowSchema.safeParse(flow).error?.issues[0];
  const issue = invalid ? {
    message: invalid.path[1] === "exclusions" ? "Enter up to 20 phrases of at most 100 characters each." :
      invalid.path[0] === "trigger" ? "Enter up to 20 keywords of at most 100 characters each." :
      invalid.path[2] === "delayMinutes" ? "Choose a whole number from 1 to 1439 minutes." : invalid.message,
    nodeId: undefined,
  } : validateFlow(flow, account.id)[0];
  const needsReview = saved && "copyReviewedRevision" in saved && saved.copyReviewedRevision === 0;

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function check() {
    if (invalid?.path[1] === "cooldownSeconds") return document.getElementById("flow-cooldown")?.focus();
    if (invalid?.path[1] === "exclusions" || flow.trigger.exclusions?.some(k => !k.trim()))
      return document.getElementById("flow-exclusions")?.focus();
    if (invalid?.path[0] === "trigger") return document.getElementById("flow-keywords")?.focus();
    if (invalid?.path[2] === "delayMinutes")
      return document.getElementById("delay-" + String(invalid.path[1]))?.focus();
    const node = flow.nodes.find(n => n.id === issue?.nodeId);
    if (visual && node) {
      const step = document.getElementById("step-" + node.id);
      step?.click();
      step?.focus();
      return;
    }
    const link = node?.type === "message" && node.links?.findIndex(l => !l.label.trim() || !validFlowLink(l.url));
    const field = node?.type === "message" && typeof link === "number" && node.links?.[link]?.label.trim() ? "url-" : "label-";
    const target = typeof link === "number" && link >= 0 ? field + node?.id + "-" + link :
      node ? "message-" + node.id :
      (flow.scope.type === "permalink" && !postPath(flow.scope.permalink)) ||
      flow.scope.type === "unset" || ((flow.scope.type === "media" || flow.scope.type === "share") && !/^\d+$/.test(flow.scope.mediaId)) ? "flow-media" :
      flow.trigger.type === "keywords" && (!flow.trigger.keywords.length || flow.trigger.keywords.some(k => !k.trim() || k.trim() === "*"))
        ? "flow-keywords" : "reply-" + flow.publicReplies?.findIndex(r => !r.trim());
    const fieldElement = document.getElementById(target);
    if (fieldElement) fieldElement.focus();
    else if (node) setVisual(true);
  }

  async function save(action: "save" | "publish" | "pause" | "resume") {
    setBusy(true);
    setError("");
    try {
      const result = await manageFlow({
        action, accountId: account.id,
        ...(saved ? { id: saved.id, revision: saved.revision } : { requestId }),
        ...(action === "save" && { name, draft: flow }),
      });
      if ("error" in result) return setError(result.error);
      const [item] = result.flows;
      setSaved(item);
      setName(item.name);
      update(item.draft);
      onSaved(item);
    } catch {
      setError("Change unconfirmed. Reload to check the latest revision.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => { if (!busy && (!dirty || confirm("Discard unsaved changes?"))) onClose(); }}>
      <DialogContent className="max-h-[95dvh] grid-cols-1 overflow-auto sm:max-w-6xl">
        <DialogTitle>Instagram flow</DialogTitle>
        <DialogDescription>{account.name} · {account.externalId}</DialogDescription>
        <fieldset className="grid min-w-0 gap-4" disabled={busy}>
          <label>Flow name
            <Input maxLength={100} value={name} onChange={e => setName(e.target.value)} />
          </label>
          <FlowTarget flow={flow} update={update} />
          <div className="flex gap-1">
            <Button variant={visual ? "outline" : "secondary"} aria-pressed={!visual} onClick={() => setVisual(false)}>Guided</Button>
            <Button variant={visual ? "secondary" : "outline"} aria-pressed={visual} onClick={() => setVisual(true)}>Visual</Button>
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="grid min-w-0 content-start gap-3">
              {(!inboxTarget(flow.scope) || !!flow.publicReplies?.length) && <PublicReplies flow={flow} update={update} />}
              {(!inboxTarget(flow.scope) || flow.includeThreads || flow.oncePerPost || flow.publicCap || flow.recovery) &&
                <FlowPublic account={account} flow={flow} update={update} />}
              {visual ? <FlowCanvas flow={flow} onChange={update} /> : <Guided flow={flow} update={update} showVisual={() => setVisual(true)} />}
              <Reminders flow={flow} update={update} />
            </div>
            <PhonePreview account={account} flow={flow} />
          </div>
        </fieldset>
        <div className="grid gap-1">
          <strong>{!saved?.active ? "Private draft" : saved.enabled ?
            saved.active.scope.type === "ad" ? "Active for simulated ad " + saved.active.scope.event + "s" :
            saved.active.scope.type === "dm" ? "Active for incoming DMs" :
            saved.active.scope.type === "share" ? "Active for shares of post " + saved.active.scope.mediaId :
            saved.active.scope.type === "story" ? "Active for new Story events" :
            saved.active.scope.type === "next" ? saved.nextMediaId ? "Active for new comments on post " + saved.nextMediaId :
              "Waiting for the next eligible publication." :
            saved.active.scope.type === "attachment" ? "Available for attachment" : "Active for new comments" :
            "Paused · existing conversations continue"}</strong>
          <small>Publishing updates the offer for new conversations. Resume uses the published version.</small>
          {account.instagramCapabilities && <small>
            Instagram opener · {account.instagramCapabilities.textOpener} · Follow check · {account.instagramCapabilities.followLookup}
            {" · "}Verified-follow policy · {account.instagramCapabilities.strictPolicy}
          </small>}
        </div>
        {needsReview && <p>Save your draft and review the target and links in Conversation flows before publishing.</p>}
        {issue && <p role="alert">{issue.nodeId && issue.nodeId + " · "}{issue.message}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <span role="status">{busy ? "Saving…" : dirty ? "Unsaved changes" : "Saved · revision " + saved?.revision}</span>
          {issue ? <Button variant="outline" onClick={check}>Check flow</Button> : <small>Flow validated</small>}
          <Button onClick={() => save("save")} disabled={busy || !dirty || !name.trim() || !!invalid}>Save draft</Button>
          {saved?.active && (
            <Button variant="outline" disabled={busy || dirty}
              onClick={() => save(saved.enabled ? "pause" : "resume")}>{saved.enabled ? "Pause" : "Resume"}</Button>
          )}
          <Button onClick={() => save("publish")} disabled={busy || dirty || !!issue || needsReview}>Publish</Button>
        </div>
        <FlowSimulator flow={flow} flowId={saved?.id} />
      </DialogContent>
    </Dialog>
  );
}
