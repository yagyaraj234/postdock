import { useState } from "react";
import { Ellipsis, Plus, Search, SquarePen, Trash2, X } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupButton,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyHeader, EmptyDescription, EmptyTitle } from "@/components/ui/empty";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Artwork, Icon } from "./art";
import { channels, names, type Channel } from "../lib/channels";
import { commentTriggerLabel } from "./comment-trigger";
import type { Account, Rule } from "../lib/schema";

export type Removal =
  | { action: "disconnect"; id: string; name: string }
  | { action: "delete" | "cancel"; id: string; revision: number; name: string };
export function SearchBox({
  placeholder,
  query,
  change,
  className = "",
}: {
  className?: string;
  placeholder: string;
  query: string;
  change: (s: string) => void;
}) {
  return (
    <InputGroup className={"min-w-32 flex-1 " + (className || "sm:max-w-72")}>
      <InputGroupInput
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(e) => change(e.target.value)}
      />
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      {query && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton aria-label="Clear search" onClick={() => change("")}>
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
export function RowActions({
  kind,
  edit,
  editLabel = `Edit ${kind}`,
  remove,
}: {
  kind: "rule" | "post";
  edit?: () => void;
  editLabel?: string;
  remove: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={kind === "rule" ? "Rule actions" : "Post actions"}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {edit && (
          <DropdownMenuItem onSelect={edit}>
            <SquarePen />
            {editLabel}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem variant="destructive" onSelect={remove}>
          <Trash2 />
          {kind === "post" ? "Cancel post" : "Delete rule"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function Columns({ labels }: { labels: string[] }) {
  return (
    <TableHeader>
      <TableRow>
        {labels.map((label) => (
          <TableHead key={label}>{label}</TableHead>
        ))}
        <TableHead className="text-right">Actions</TableHead>
      </TableRow>
    </TableHeader>
  );
}
export function AccountOption({ account }: { account: Account }) {
  return (
    <SelectItem value={account.id}>
      <span className="account-name">{account.name}</span>
      <span className="shrink-0">· {account.externalId}</span>
    </SelectItem>
  );
}
export function accountStatus(a: Account) {
  return !a.connected
    ? "Disconnected"
    : a.expiresAt && a.expiresAt <= new Date()
      ? "Expired"
      : "Connected";
}
function ruleStatus(rule: Rule, account?: Account) {
  if (!rule.enabled) return "Paused";
  if (!account) return "Account unavailable";
  if (accountStatus(account) !== "Connected") return "Reconnect required";
  return account.refreshFailedAt ? "Active · Renewal failed" : "Active";
}
export function Accounts({
  accounts,
  connect,
  remove,
}: {
  accounts: Account[];
  connect: (c?: Channel) => void;
  remove: (r: Removal) => void;
}) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState("all");
  const [filter, setFilter] = useState("current");
  if (!accounts.length)
    return (
      <Empty className="min-h-[62vh]">
        <EmptyHeader>
          <EmptyTitle>No connected accounts yet</EmptyTitle>
          <EmptyDescription>Add a profile or Telegram chat to start publishing.</EmptyDescription>
        </EmptyHeader>
        <Button onClick={() => connect()}>
          <Plus />
          Connect your first account
        </Button>
      </Empty>
    );
  const term = query.trim().toLowerCase();
  const rows = accounts.filter((a) =>
    (platform === "all" || a.channel === platform) &&
    (filter === "all" || (filter === "current" ? a.connected : accountStatus(a) === filter)) &&
    [a.name, a.externalId, names[a.channel]].join(" ").toLowerCase().includes(term),
  );
  const filtered = term || platform !== "all" || filter !== "current";
  return (
    <>
      <div className="tools">
        <SearchBox placeholder="Search accounts" query={query} change={setQuery} />
        <Select value={platform} onValueChange={setPlatform}>
          <SelectTrigger aria-label="Filter by platform">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              <SelectItem value="all">All platforms</SelectItem>
              {channels.map((c) => (
                <SelectItem key={c} value={c}>{names[c]}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              <SelectItem value="current">Current accounts</SelectItem>
              <SelectItem value="all">All statuses</SelectItem>
              {["Connected", "Expired", "Disconnected"].map((status) => (
                <SelectItem key={status} value={status}>{status}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {!rows.length ? (
        <Empty>
          {filtered ? (
            <>
              No matching accounts.
              <Button variant="outline" onClick={() => {
                setQuery("");
                setPlatform("all");
                setFilter("current");
              }}>
                Clear filters
              </Button>
            </>
          ) : (
            <>
              No connected accounts.
              <Button variant="outline" onClick={() => setFilter("Disconnected")}>
                View disconnected accounts
              </Button>
            </>
          )}
        </Empty>
      ) : (
        <Table className="records">
          <Columns labels={["Account", "Platform", "Status"]} />
          <TableBody>
            {rows.map((a) => (
              <AccountRow key={a.id} account={a} connect={connect} remove={remove} />
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}

const capabilityLabels = {
  comments: "Comment subscription",
  messages: "Message subscription",
  postbacks: "Postback subscription",
  textOpener: "Text opener",
  buttonOpener: "Button opener",
  typedReplies: "Typed replies",
  consent: "Consent",
  followLookup: "Follow lookup",
  strictPolicy: "Required follow policy",
  media: "Rich media",
  rejection: "Rejection detection",
} as const;
const ready = (v: string) => v === "Verified" || v === "Simulated";

function AccountRow({ account: a, connect, remove }: {
  account: Account;
  connect: (c?: Channel) => void;
  remove: (r: Removal) => void;
}) {
  const [open, setOpen] = useState(false);
  const status = accountStatus(a);
  const caps = a.instagramCapabilities;
  const social = a.socialCapabilities;
  const operations = social ? Object.entries(social.operations) : [];
  const values = caps ? Object.keys(capabilityLabels).map((k) => caps[k as keyof typeof capabilityLabels]) : [];
  const days = a.expiresAt ? Math.ceil((+a.expiresAt - Date.now()) / 864e5) : Infinity;
  const reconnect = status !== "Connected" || !!a.refreshFailedAt;
  const disconnect = () => remove({
    action: "disconnect",
    id: a.id,
    name: [names[a.channel], a.externalId, a.name].join(" · "),
  });
  return (
    <TableRow>
      <TableCell>
        <button type="button" className="flex items-center gap-2.5 text-left" onClick={() => setOpen(true)}>
          <Avatar aria-hidden className="size-6 text-[11px]">
            <AvatarFallback>{Array.from(a.name.replace(/^@/, ""))[0]?.toUpperCase()}</AvatarFallback>
          </Avatar>
          <strong className="truncate font-medium">{a.name}</strong>
        </button>
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <Icon channel={a.channel} />
          {names[a.channel]}
        </span>
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-x-2">
          <span className="status" data-state={status}>{status}</span>
          {a.refreshFailedAt ? <small className="text-destructive">Renewal failed</small>
            : status === "Connected" && days <= 14 && (
              <small className="text-amber-700 dark:text-amber-400">Expires in {days}d</small>
            )}
          {caps && (
            <button type="button" onClick={() => setOpen(true)}
              className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Messaging capabilities · {values.filter(ready).length}/{values.length} ready
            </button>
          )}
          {social && (
            <button type="button" onClick={() => setOpen(true)}
              className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Channel capabilities · {operations.filter(([, o]) => o.status === "supported").length}/{operations.length} supported
            </button>
          )}
        </span>
      </TableCell>
      <TableCell>
        {reconnect && (
          <Button variant="outline" size="sm" onClick={() => connect(a.channel)}>Reconnect</Button>
        )}
        {a.connected && <Button variant="ghost" size="sm" onClick={disconnect}>Disconnect</Button>}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="gap-5 text-left sm:max-w-md">
            <DialogHeader className="flex-row items-center gap-3">
              <Avatar aria-hidden>
                <AvatarFallback>{Array.from(a.name.replace(/^@/, ""))[0]?.toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <DialogTitle className="truncate">{a.name}</DialogTitle>
                <DialogDescription className="font-mono text-xs">{names[a.channel]} · {a.externalId}</DialogDescription>
              </div>
            </DialogHeader>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Status</dt>
              <dd><span className="status" data-state={status}>{status}</span></dd>
              {a.expiresAt && (
                <>
                  <dt className="text-muted-foreground">{status === "Expired" ? "Expired" : "Expires"}</dt>
                  <dd>{a.expiresAt.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd>
                </>
              )}
              {a.refreshFailedAt && (
                <>
                  <dt className="text-muted-foreground">Renewal failed</dt>
                  <dd className="text-destructive">{a.refreshFailedAt.toLocaleString()}</dd>
                </>
              )}
            </dl>
            {caps && (
              <section className="grid gap-2">
                <header className="flex items-baseline justify-between">
                  <h3 className="font-medium">Messaging capabilities</h3>
                  <small>{caps.checkedAt ? "Checked " + caps.checkedAt.slice(0, 10) + " UTC" : "Not checked yet"}</small>
                </header>
                <small>{caps.login}</small>
                <dl className="grid grid-cols-[1fr_auto] overflow-hidden rounded-lg border text-[13px]">
                  {Object.entries(capabilityLabels).map(([key, label]) => {
                    const value = caps[key as keyof typeof capabilityLabels];
                    return (
                      <div key={key} className="contents [&>*]:border-b [&:last-child>*]:border-b-0">
                        <dt className="px-3 py-1.5">{label}</dt>
                        <dd className="px-3 py-1.5 text-right">
                          <span className="status" data-state={ready(value) ? "Active" : value === "Missing" ? "failed" : value}>
                            {value}
                          </span>
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {caps.recovery} Only verified actions can go live. A required follow check also needs policy clearance.
                </p>
              </section>
            )}
            {social && (
              <section className="grid gap-2">
                <header className="flex items-baseline justify-between">
                  <h3 className="font-medium">Channel capabilities</h3>
                  <small>{social.formats.join(", ")}</small>
                </header>
                <dl className="grid overflow-hidden rounded-lg border text-[13px]">
                  {operations.map(([name, operation]) => (
                    <div key={name} className="grid grid-cols-[1fr_auto] gap-x-3 border-b px-3 py-1.5 last:border-b-0">
                      <dt className="capitalize">{name.replace(/([A-Z])/g, " $1").toLowerCase()}</dt>
                      <dd className="text-right">
                        <span className="status" data-state={operation.status === "supported" ? "Active" : operation.status === "access-blocked" ? "failed" : operation.status}>
                          {operation.status.replace("-", " ")}
                        </span>
                      </dd>
                      <dd className="col-span-2 text-xs text-muted-foreground">{operation.reason}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Access and quota depend on provider approval. Check your provider dashboard for costs.
                </p>
              </section>
            )}
            {(reconnect || a.connected) && (
              <DialogFooter>
                {a.connected && (
                  <Button variant="ghost" className="text-destructive sm:mr-auto" onClick={() => { setOpen(false); disconnect(); }}>
                    Disconnect
                  </Button>
                )}
                {reconnect && <Button onClick={() => { setOpen(false); connect(a.channel); }}>Reconnect</Button>}
              </DialogFooter>
            )}
          </DialogContent>
        </Dialog>
      </TableCell>
    </TableRow>
  );
}

function RuleFilter({ label, value, onChange, children }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        <SelectGroup>{children}</SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function Automations({
  accounts,
  rules,
  connect,
  edit,
  remove,
}: {
  accounts: Account[];
  rules: Rule[];
  connect?: () => void;
  edit?: (rule?: Rule) => void;
  remove: (r: Removal) => void;
}) {
  const [query, setQuery] = useState("");
  const [accountId, setAccountId] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [trigger, setTrigger] = useState("all");
  const profiles = accounts.filter((a) => a.channel === "instagram");
  const needsAccount = connect && !profiles.some((a) => accountStatus(a) === "Connected");
  if (!rules.length)
    return (
      <Empty className="min-h-[62vh]">
        <EmptyHeader>
          <Artwork replies />
          <EmptyTitle>No reply rules yet</EmptyTitle>
          <EmptyDescription>Send a private message with your links when someone comments a keyword such as “Link”.</EmptyDescription>
        </EmptyHeader>
        {needsAccount ? (
          <Button onClick={connect}>
            {profiles.length ? "Reconnect" : "Connect"} Instagram
          </Button>
        ) : (
          <Button disabled={!edit} onClick={() => edit?.()}>
            <Plus />
            Create rule
          </Button>
        )}
      </Empty>
    );
  const term = query.trim().toLowerCase();
  const filtered = term || accountId !== "all" || statusFilter !== "all" || trigger !== "all";
  const rows = rules
    .map((rule) => {
      const account = accounts.find((a) => a.id === rule.accountId);
      return { rule, name: account?.name ?? rule.accountId, status: ruleStatus(rule, account) };
    })
    .filter(({ rule: r, name, status }) =>
      (accountId === "all" || r.accountId === accountId) &&
      (statusFilter === "all" || status === statusFilter) &&
      (trigger === "all" || (r.trigger?.type ?? (r.keyword === "*" ? "any_comment" : "keywords")) === trigger) &&
      [name, commentTriggerLabel(r.keyword, r.trigger), r.mediaId || "All posts and Reels", r.dm, r.reply, ...(r.publicReplies ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  return (
    <>
      <div className="tools">
        <SearchBox placeholder="Search rules" query={query} change={setQuery} />
        <RuleFilter label="Filter by account" value={accountId} onChange={setAccountId}>
          <SelectItem value="all">All accounts</SelectItem>
          {profiles.map((a) => <AccountOption key={a.id} account={a} />)}
        </RuleFilter>
        <RuleFilter label="Filter by status" value={statusFilter} onChange={setStatusFilter}>
          <SelectItem value="all">All statuses</SelectItem>
          {["Active", "Paused", "Reconnect required", "Active · Renewal failed", "Account unavailable"].map((status) => (
            <SelectItem key={status} value={status}>{status}</SelectItem>
          ))}
        </RuleFilter>
        <RuleFilter label="Filter by trigger" value={trigger} onChange={setTrigger}>
          <SelectItem value="all">All triggers</SelectItem>
          <SelectItem value="any_comment">Any comment</SelectItem>
          <SelectItem value="keywords">Keywords</SelectItem>
        </RuleFilter>
        {/* Always mounted so the controls after it never shift; hidden when there's nothing to clear. */}
        <Button variant="ghost" size="sm" className={filtered ? "" : "invisible"} aria-hidden={!filtered}
          tabIndex={filtered ? undefined : -1} onClick={() => {
            setQuery("");
            setAccountId("all");
            setStatusFilter("all");
            setTrigger("all");
          }}>
          <X /> Clear filters
        </Button>
        {needsAccount && <Button onClick={connect}>Reconnect Instagram</Button>}
        <small aria-live="polite" className="tabular-nums">
          {rows.length} of {rules.length}
        </small>
      </div>
      <Table className="records">
        <Columns labels={["Account", "Keyword", "Target", "Replies", "Status"]} />
        <TableBody>
          {rows.map(({ rule: r, name, status }) => {
            const keyword = commentTriggerLabel(r.keyword, r.trigger);
            return (
              <TableRow key={r.id}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Icon channel="instagram" />
                    <span className="min-w-0 truncate" title={name}>
                      {name}
                    </span>
                  </span>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary" className="max-w-full" title={keyword}>
                    <code className="min-w-0 truncate">{keyword}</code>
                  </Badge>
                </TableCell>
                <TableCell>
                  <span className="whitespace-nowrap">{r.mediaId || "All posts and Reels"}</span>
                </TableCell>
                <TableCell className="w-1/3 *:truncate *:[contain:inline-size]">
                  {(r.publicReplies ?? (r.reply ? [r.reply] : [])).map((reply, i) => (
                    <p key={i}>
                      <small>Public · </small>
                      {reply}
                    </p>
                  ))}
                  {r.dm && (
                    <p>
                      <small>Private · </small>
                      {r.dm}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  <span className="status" data-state={status}>
                    {status}
                  </span>
                </TableCell>
                <TableCell>
                  <RowActions
                    kind="rule"
                    edit={edit && (() => edit(r))}
                    remove={() => remove({ action: "delete", id: r.id, revision: r.revision, name: keyword })}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && <Empty>No matching rules.</Empty>}
    </>
  );
}
