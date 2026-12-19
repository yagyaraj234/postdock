"use client";
import { LoadingRows } from "./dashboard-loading";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { variants, renderMessage, type Flow } from "../lib/flow";
import type { StoredFlow, FlowCommand } from "../lib/flow-store";
import type { Account } from "../lib/schema";
import { media } from "./actions";
import { AccountOption } from "./collections";
import { manageFlow } from "./flow-actions";
import { FlowFaq } from "./flow-faq";
import { FlowPacing } from "./flow-pacing";
import { PostCover, scopeLabel, type FlowPost } from "./flow-target";
import { FlowCampaigns } from "./flow-campaigns";
import { PrivateAudience } from "./flow-audience";
import { FlowRecovery } from "./flow-recovery";

const FlowEditor = dynamic(() => import("./flow-editor").then(module => module.FlowEditor), {
  loading: () => <p role="status">Loading flow editor…</p>,
});

function changeFilters(values: Record<string, string>, clear = false) {
  const url = new URL(location.href);
  if (clear) for (const key of ["flowProfile", "flowStatus", "flowQuery", "flowSort"]) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href !== location.href) history.pushState(null, "", url);
}

export function FlowLibrary({ accounts }: { accounts: Account[] }) {
  const params = useSearchParams();
  const profile = params.get("flowProfile") || "all";
  const account = accounts.find(a => a.id === profile) ?? (accounts.length === 1 ? accounts[0] : undefined);
  const status = params.get("flowStatus") || "all";
  const sort = params.get("flowSort") || "activity";
  const query = params.get("flowQuery") || "";
  // Controlled and synced from the URL, so submitting keeps focus (a remounting key dropped it).
  const [typed, setTyped] = useState(query);
  useEffect(() => setTyped(query), [query]);
  // undefined until the first answer, so the list can hold its space instead of jumping in.
  const [loaded, setItems] = useState<StoredFlow[]>();
  const items = loaded ?? [];
  const [posts, setPosts] = useState<Record<string, FlowPost>>({});
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ accountId: string; initial?: StoredFlow; preset?: "direct" | "conversation" }>();
  const [dialog, setDialog] = useState<{ item: StoredFlow; action: "review" | "copy"; requestId?: string }>();
  const [busy, setBusy] = useState(false);
  const [destinationId, setDestinationId] = useState("");
  const [name, setName] = useState("");
  const save = (saved: StoredFlow) => setItems(current => [saved, ...(current ?? []).filter(item => item.id !== saved.id)]);
  async function change({ accountId, id, revision }: StoredFlow, action: FlowCommand["action"]) {
    setBusy(true);
    setError("");
    try {
      const result = await manageFlow({
        action, accountId, id, revision,
        ...(action === "copy" && { destinationId, name, requestId: dialog?.requestId }),
      });
      if ("error" in result) return setError(result.error);
      save(result.flows[0]);
      if (action === "copy") changeFilters({ flowProfile: destinationId }, true);
      setDialog(undefined);
    } catch {
      setError("Change unconfirmed. Reload to review before trying again.");
    } finally {
      setBusy(false);
    }
  }
  const ids = accounts.map(a => a.id).join(",");

  useEffect(() => {
    let cancelled = false;
    setError("");
    Promise.all(ids.split(",").map(async accountId => {
      const result = await manageFlow({ action: "list", accountId });
      if ("error" in result) throw Error();
      return result.flows;
    })).then(groups => {
      if (!cancelled) setItems(groups.flat());
    }).catch(() => { if (!cancelled) setError("Could not load flows. Reload to retry."); });
    return () => { cancelled = true; };
  }, [ids]);

  const targets = [...new Set(items.filter(item =>
    item.nextMediaId || item.draft.scope.type === "media" || item.active?.scope.type === "media").map(item => item.accountId))].join(",");
  useEffect(() => {
    let cancelled = false;
    if (targets) for (const id of targets.split(",")) {
      media(id, true).then(result => {
        if (cancelled || !result.items) return;
        const byId = Object.fromEntries(result.items.map(post => [id + post.id, post]));
        setPosts(current => ({ ...current, ...byId }));
      }).catch(() => { /* Numeric targets remain available offline. */ });
    }
    return () => { cancelled = true; };
  }, [targets]);

  const rows = items.flatMap(item => {
    const owner = accounts.find(a => a.id === item.accountId);
    if (!owner || (profile !== "all" && owner.id !== profile)) return [];
    const state = item.archivedAt ? "Archived" : item.enabled ? "Active" : item.active ? "Paused" : "Draft";
    if (status === "Pending" ? !item.pending.length : status !== "all" && state !== status) return [];
    const draft = item.draft.scope;
    const scope: Flow["scope"] = item.nextMediaId ? { type: "media", mediaId: item.nextMediaId } : item.active?.scope ?? draft;
    const post = scope.type === "media" ? posts[owner.id + scope.mediaId] : undefined;
    const draftPost = draft.type === "media" ? posts[owner.id + draft.mediaId] : undefined;
    const target = scopeLabel(scope);
    const draftTarget = scopeLabel(draft);
    const fields = [item.name, owner.name, target, draftTarget, post?.permalink, draftPost?.permalink];
    if (!fields.some(field => field?.toLowerCase().includes(query.toLowerCase()))) return [];
    return [{ item, owner, state, target, draftTarget, post }];
  }).sort((a, b) => sort === "name" ? a.item.name.localeCompare(b.item.name) :
    b.item.lastActivity.getTime() - a.item.lastActivity.getTime());
  const editorAccount = accounts.find(a => a.id === editing?.accountId);

  return (
    <section aria-label="Conversation flows" className="border-b">
      <div className="tools">
        <h2 className="font-medium">Conversation flows</h2>
        <Select value={profile} onValueChange={flowProfile => changeFilters({ flowProfile })}>
          <SelectTrigger aria-label="Flow profile"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All profiles</SelectItem>
            {accounts.map(a => <AccountOption key={a.id} account={a} />)}
          </SelectContent>
        </Select>
        <Button disabled={!account} onClick={() => account && setEditing({ accountId: account.id })}>New flow</Button>
        <Button disabled={!account} variant="outline" onClick={() => account && setEditing({ accountId: account.id, preset: "direct" })}>New direct flow</Button>
        {account && <PrivateAudience key={account.id} account={account} />}
        {account && <FlowFaq key={"faq:" + account.id} account={account} />}
        {account && <FlowPacing key={"pacing:" + account.id} account={account} />}
        {account && <FlowCampaigns key={"campaign-" + account.id} account={account} />}
        {!account && <small>Select a profile to create a flow.</small>}
      </div>
      <div className="tools">
        <form className="flex gap-1" onSubmit={event => {
          event.preventDefault();
          changeFilters({ flowQuery: String(new FormData(event.currentTarget).get("query")).trim() });
        }}>
          <Input type="search" aria-label="Search flows" placeholder="Name, handle or permalink" name="query"
            value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Button variant="outline">Search</Button>
        </form>
        <Select value={status} onValueChange={flowStatus => changeFilters({ flowStatus })}>
          <SelectTrigger aria-label="Flow status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {["Active", "Draft", "Pending", "Paused", "Archived"].map(s => <SelectItem value={s} key={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={sort} onValueChange={flowSort => changeFilters({ flowSort })}>
          <SelectTrigger aria-label="Sort flows"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="activity">Last activity</SelectItem>
            <SelectItem value="name">Name A–Z</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="ghost" onClick={() => changeFilters({}, true)}>Clear flow filters</Button>
      </div>
      {error && !dialog && <p role="alert">{error}</p>}
      {!loaded && !error && <div role="status" aria-label="Loading flows"><LoadingRows /></div>}
      {rows.map(({ item, owner, state, target, draftTarget, post }) => (
        <div key={item.id} className="flex flex-wrap items-center gap-3 border-t p-3">
          {/* Fixed box: the cover loads later and must not push the text sideways. */}
          <div className="size-12 shrink-0 overflow-hidden rounded bg-muted">
            <PostCover decorative post={post} className="size-12 object-cover" />
          </div>
          <div className="min-w-40 flex-1 wrap-anywhere">
            <strong>{item.name} · {state}</strong>
            <p>{owner.name} · {post?.permalink.startsWith("https://www.instagram.com/") ?
              <a target="_blank" rel="noreferrer" className="underline" href={post.permalink}>{target}</a> : target}</p>
            {target !== draftTarget && <p>Draft · {draftTarget}</p>}
            {item.pending.map(post => (
              <Link key={post.id} className="block underline" href={"/?post=" + post.id}>
                Pending · {post.title || post.id}
              </Link>
            ))}
            <small>Last activity {item.lastActivity.toLocaleString()}</small>
          </div>
          {!item.archivedAt && <>
            {owner.instagramCapabilities?.textOpener === "Simulated" &&
              <FlowRecovery key={item.revision} item={item} profile={owner.name} />}
            <Button className="max-w-full" disabled={busy} variant="outline" onClick={() => setEditing({ accountId: item.accountId, initial: item })}>
              <span className="truncate">Edit {item.name}</span>
            </Button>
            <Button disabled={busy} variant="outline" aria-label={"Copy " + item.name} onClick={() => {
              setDestinationId("");
              setName(("Copy of " + item.name).slice(0, 100));
              setError("");
              setDialog({ action: "copy", item, requestId: crypto.randomUUID() });
            }}>Copy</Button>
            {item.copyReviewedRevision === 0 &&
              <Button disabled={busy} aria-label={"Review " + item.name} onClick={() => {
                setError("");
                setDialog({ action: "review", item });
              }}>Review</Button>}
          </>}
          <Button disabled={busy} variant="ghost" aria-label={(item.archivedAt ? "Restore " : "Archive ") + item.name}
            onClick={() => change(item, item.archivedAt ? "restore" : "archive")}>
            {item.archivedAt ? "Restore" : "Archive"}
          </Button>
        </div>
      ))}
      {dialog && <Dialog open onOpenChange={() => { if (!busy) { setDialog(undefined); setError(""); } }}>
        <DialogContent className="max-h-[90dvh] overflow-auto wrap-anywhere">
          <DialogTitle>{dialog.action === "copy" ? "Copy " : "Review "}{dialog.item.name}</DialogTitle>
          <DialogDescription>
            {accounts.find(a => a.id === dialog.item.accountId)?.name} · revision {dialog.item.revision}
          </DialogDescription>
          {dialog.action === "copy" ? <>
            <p>The copy starts disabled. Choose a new post and replace the links before publishing.</p>
            <Select disabled={busy} value={destinationId} onValueChange={setDestinationId}>
              <SelectTrigger aria-label="Destination profile"><SelectValue placeholder="Destination profile" /></SelectTrigger>
              <SelectContent>{accounts.filter(a => a.connected).map(a => <AccountOption key={a.id} account={a} />)}</SelectContent>
            </Select>
            <label>Copy name<Input disabled={busy} maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
            <Button disabled={busy || !name.trim() || !destinationId} onClick={() => change(dialog.item, "copy")}>Create disabled copy</Button>
          </> : <>
            <strong className="wrap-anywhere">{["unset", "profile"].includes(dialog.item.draft.scope.type)
              ? "Choose a new post in Edit" : scopeLabel(dialog.item.draft.scope)}</strong>
            {dialog.item.draft.publicReplies?.map((text, i) => <p key={i}>Public · {text}</p>)}
            {dialog.item.draft.nodes.map(node => node.type === "message" &&
              variants(node).map((text, i) => <p key={node.id + ":" + i} className="whitespace-pre-wrap">
                {node.alternate && (i ? "B · " : "A · ")}{renderMessage({ ...node, text })}
              </p>))}
            {Object.entries(dialog.item.draft.reminders ?? {}).map(([key, reminder]) =>
              <p key={key}>Reminder · {reminder?.text}</p>)}
            {dialog.item.draft.recovery && <p>Recovery · {dialog.item.draft.recovery.text}</p>}
            <Button disabled={busy} onClick={() => change(dialog.item, "review")}>Confirm target and links</Button>
          </>}
          {error && <p role="alert">{error}</p>}
        </DialogContent>
      </Dialog>}
      {editing && editorAccount && <FlowEditor key={editorAccount.id} account={editorAccount} initial={editing.initial}
        preset={editing.preset} onClose={() => setEditing(undefined)}
        onSaved={save} />}
    </section>
  );
}
