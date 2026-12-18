"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Viewport } from "@xyflow/react";
import type { EditorPanel } from "./flow-canvas";
import { MessageFields } from "./flow-message-fields";
import { ListChecks, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { personalize } from "../lib/flow-variation";
import { variants, questionPrompt, flowSchema, inboxTarget, nextNode, postPath, renderMessage, sampleFlow, validateFlow, validFlowLink, type Flow } from "../lib/flow";
import type { StoredFlow } from "../lib/flow-store";
import type { Account } from "../lib/schema";
import { ReplyInputs } from "./public-replies";
import { FlowTarget, PostCover, scopeLabel, useFlowMedia, type FlowPost } from "./flow-target";
import { branchLabel } from "./flow-branches";
import { FlowPublic } from "./flow-public";
import { manageFlow } from "./flow-actions";

const FlowSimulator = dynamic(() => import("./flow-simulator"), {
  loading: () => <p role="status">Loading simulator…</p>,
});
const FlowCanvas = dynamic(() => import("./flow-canvas"), {
  loading: () => <p className="p-4" role="status">Loading canvas…</p>,
});

function PhonePreview({ account, flow, post }: { account: Account; flow: Flow; post?: FlowPost }) {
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
      <PostCover post={post} />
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

const defaultReplies = ["Check your DMs!", "Just sent you a message.", "Thanks! Take a look in your inbox."];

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
        return <MessageFields key={node.id} flow={flow} node={node}
          update={step => update({ ...flow, nodes: flow.nodes.map(n => n === node ? step : n) })} />;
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
  const [visual, setVisual] = useState(true);
  const [panel, showPanel] = useState<EditorPanel>(null);
  const viewport = useRef<Viewport | null>(null);
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [flow, update] = useState<Flow>(() => initial?.draft ?? {
    ...sampleFlow(account.id, preset), publicReplies: defaultReplies,
  });
  const library = useFlowMedia(flow);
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
    function focus(id: string) {
      if (visual) flushSync(() => showPanel(/^(delay-|reply-)/.test(id) ? "Settings" : "Trigger"));
      document.getElementById(id)?.focus();
    }
    if (invalid?.path[1] === "cooldownSeconds") return focus("flow-cooldown");
    if (invalid?.path[1] === "exclusions" || flow.trigger.exclusions?.some(k => !k.trim()))
      return focus("flow-exclusions");
    if (invalid?.path[0] === "trigger") return focus("flow-keywords");
    if (invalid?.path[2] === "delayMinutes")
      return focus("delay-" + String(invalid.path[1]));
    const node = flow.nodes.find(n => n.id === issue?.nodeId);
    if (visual && node) {
      const step = document.getElementById("list-step-" + node.id) ?? document.getElementById("step-" + node.id);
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
    if (!node) return focus(target);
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

  function updateTarget(next: Flow) {
    // Only untouched presets follow scope changes. Keep custom replies for explicit review.
    if (!saved && (next.publicReplies === defaultReplies || next.publicReplies === undefined)) {
      update({ ...next, publicReplies: inboxTarget(next.scope) ? undefined : defaultReplies });
    } else update(next);
  }

  const target = <FlowTarget flow={flow} update={updateTarget} library={library} />;
  const settings = <>
    {(!inboxTarget(flow.scope) || !!flow.publicReplies?.length) &&
      <ReplyInputs values={flow.publicReplies ?? []} addLabel="Add public reply"
        onChange={publicReplies => update({ ...flow, publicReplies })} />}
    {(!inboxTarget(flow.scope) || flow.includeThreads || flow.oncePerPost || flow.publicCap || flow.recovery) &&
      <FlowPublic account={account} flow={flow} update={update} />}
    <Reminders flow={flow} update={update} />
    <div className="grid gap-1 border-t pt-3 text-muted-foreground">
      <small>Publishing updates the offer for new conversations. Resume uses the published version.</small>
      {account.instagramCapabilities && <small>
        Instagram opener · {account.instagramCapabilities.textOpener} · Follow check · {account.instagramCapabilities.followLookup}
        {" · "}Verified-follow policy · {account.instagramCapabilities.strictPolicy}
      </small>}
    </div>
  </>;
  const preview = <PhonePreview flow={flow} account={account} post={library.post} />;
  const simulator = <FlowSimulator flow={flow} flowId={saved?.id} />;

  return (
    <Dialog open onOpenChange={() => { if (!busy && (!dirty || confirm("Discard unsaved changes?"))) onClose(); }}>
      <DialogContent
        onEscapeKeyDown={event => {
          if (visual && panel) {
            event.preventDefault();
            showPanel(null);
          }
        }}
        className="h-dvh max-w-none grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-none p-0 sm:max-w-none">
        <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2 pr-11 sm:gap-4 sm:px-5 sm:pr-12">
          <div className="min-w-0 flex-1">
            <DialogTitle className="sr-only">Instagram flow</DialogTitle>
            <Input aria-label="Flow name" placeholder="Untitled flow" maxLength={100} disabled={busy}
              className="h-7 max-w-md border-transparent px-1 text-base font-semibold shadow-none hover:border-input"
              value={name} onChange={e => setName(e.target.value)} />
            <DialogDescription className="truncate px-1 text-xs">{account.name} · {account.externalId}</DialogDescription>
          </div>
          <div role="group" aria-label="Editor view" className="flex gap-1 rounded-lg bg-muted p-1">
            <Button size="sm" variant={visual ? "outline" : "ghost"} aria-pressed={visual} onClick={() => setVisual(true)}>
              <Workflow /> Visual
            </Button>
            <Button size="sm" variant={visual ? "ghost" : "outline"} aria-pressed={!visual}
              onClick={() => { showPanel(null); setVisual(false); }}>
              <ListChecks /> Guided
            </Button>
          </div>
          <div className="flex items-center gap-2 max-sm:-mr-8 max-sm:basis-full sm:justify-end lg:flex-1">
            <Button variant="outline" onClick={() => save("save")} disabled={busy || !dirty || !name.trim() || !!invalid}>Save draft</Button>
            {saved?.active && (
              <Button variant="outline" disabled={busy || dirty}
                onClick={() => save(saved.enabled ? "pause" : "resume")}>{saved.enabled ? "Pause" : "Resume"}</Button>
            )}
            <Button onClick={() => save("publish")} disabled={busy || dirty || !!issue || needsReview}>Publish</Button>
          </div>
        </header>
        {visual ? (
          <fieldset className="relative min-h-0 min-w-0 disabled:pointer-events-none" disabled={busy}>
            <FlowCanvas flow={flow} post={library.post} onChange={update} panel={panel} showPanel={showPanel} viewport={viewport}>
              {panel === "Trigger" && target}
              {panel === "Settings" && settings}
              {panel === "Preview" && <><div>{preview}</div>{simulator}</>}
            </FlowCanvas>
          </fieldset>
        ) : (
          <div className="overflow-auto">
            <fieldset disabled={busy} className="mx-auto grid min-w-0 max-w-5xl grid-cols-1 gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="@container grid min-w-0 content-start gap-4">
                {target}
                <Guided flow={flow} update={update} showVisual={() => setVisual(true)} />
                {settings}
                {simulator}
              </div>
              {preview}
            </fieldset>
          </div>
        )}
        <footer className="flex max-h-[20dvh] flex-wrap items-center gap-x-4 gap-y-1 overflow-auto border-t px-4 py-2 text-xs">
          <strong>{!saved?.active ? "Private draft" : saved.enabled ?
            saved.active.scope.type === "ad" ? "Active for simulated ad " + saved.active.scope.event + "s" :
            saved.active.scope.type === "dm" ? "Active for incoming DMs" :
            saved.active.scope.type === "share" ? "Active for shares of post " + saved.active.scope.mediaId :
            saved.active.scope.type === "story" ? "Active for new Story events" :
            saved.active.scope.type === "next" ? saved.nextMediaId ? "Active for new comments on post " + saved.nextMediaId :
              "Waiting for the next eligible publication." :
            saved.active.scope.type === "attachment" ? "Available for attachment" : "Active for new comments" :
            "Paused · existing conversations continue"}</strong>
          <span role="status">{busy ? "Saving…" : dirty ? "Unsaved changes" : "Saved · revision " + saved?.revision}</span>
          {visual && !!flow.publicReplies?.length && <button type="button" className="cursor-pointer underline underline-offset-2"
            onClick={() => showPanel("Settings")}>Public reply · 1 of {flow.publicReplies.length}</button>}
          {issue ? <Button size="sm" variant="outline" onClick={check}>Check flow</Button> : <small>Flow validated</small>}
          {needsReview && <p>Save your draft and review the target and links in Conversation flows before publishing.</p>}
          {issue && <p role="alert" className="wrap-anywhere">{issue.nodeId && issue.nodeId + " · "}{issue.message}</p>}
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
