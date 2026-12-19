import { socialCapabilities } from "../lib/social/capabilities";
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
}: {
  placeholder: string;
  query: string;
  change: (s: string) => void;
}) {
  return (
    <InputGroup className="min-w-32 flex-1 sm:max-w-72">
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
            {rows.map((a) => {
              const status = accountStatus(a);
              const capabilities = socialCapabilities(a.channel, a.connected, a.expiresAt, a.grantedScope);
              return (
                <TableRow key={a.id}>
                  <TableCell className="max-[700px]:w-full">
                    <div className="flex items-center gap-3">
                      <Avatar aria-hidden>
                        <AvatarFallback>{Array.from(a.name.replace(/^@/, ""))[0]?.toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <strong className="font-medium">{a.name}</strong>
                        <small className="block font-mono">{a.externalId}</small>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <Icon channel={a.channel} />
                      {names[a.channel]}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="status" data-state={status}>{status}</span>
                    {a.expiresAt && (
                      <small className="block">
                        {status === "Expired" ? "Expired" : "Expires"} {a.expiresAt.toLocaleString()}
                      </small>
                    )}
                    {capabilities && <details className="mt-1 max-w-80 whitespace-normal text-sm">
                      <summary>Channel capabilities</summary>
                      <p>Formats: {capabilities.formats.join(", ")}</p>
                      <p>Access and quota depend on provider approval. Check your provider dashboard for costs.</p>
                      <dl>{Object.entries(capabilities.operations).map(([name, operation]) => <div key={name}>
                        <dt className="font-medium capitalize">{name.replace(/([A-Z])/g, " $1").toLowerCase()} · {operation.status}</dt>
                        <dd>{operation.reason}</dd>
                      </div>)}</dl>
                    </details>}
                    {a.instagramCapabilities && (
                      <details className="mt-1 text-sm whitespace-normal">
                        <summary className="cursor-pointer">Messaging capabilities</summary>
                        <p>{a.instagramCapabilities.login}</p>
                        <small>{a.instagramCapabilities.checkedAt
                          ? "Checked " + a.instagramCapabilities.checkedAt.slice(0, 10) + " UTC"
                          : "Subscriptions not checked."}</small>
                        <dl className="grid grid-cols-[auto_auto] gap-x-3">
                          {Object.entries({
                            "Comment subscription": a.instagramCapabilities.comments,
                            "Message subscription": a.instagramCapabilities.messages,
                            "Postback subscription": a.instagramCapabilities.postbacks,
                            "Text opener": a.instagramCapabilities.textOpener,
                            "Button opener": a.instagramCapabilities.buttonOpener,
                            "Typed replies": a.instagramCapabilities.typedReplies,
                            "Consent": a.instagramCapabilities.consent,
                            "Follow lookup": a.instagramCapabilities.followLookup,
                            "Required follow policy": a.instagramCapabilities.strictPolicy,
                            "Rich media": a.instagramCapabilities.media,
                            "Rejection detection": a.instagramCapabilities.rejection,
                          }).map(([label, value]) => (
                            <div key={label} className="contents"><dt>{label}</dt><dd>{value}</dd></div>
                          ))}
                        </dl>
                        <p className="mt-1 max-w-72 text-muted-foreground">
                          {a.instagramCapabilities.recovery} Only verified actions can go live. A required follow check also needs policy clearance.
                        </p>
                      </details>
                    )}
                    {a.refreshFailedAt && (
                      <small className="block text-destructive">
                        Renewal failed {a.refreshFailedAt.toLocaleString()}
                      </small>
                    )}
                  </TableCell>
                  <TableCell>
                    {(status !== "Connected" || a.refreshFailedAt) && (
                      <Button variant="outline" size="sm" onClick={() => connect(a.channel)}>
                        Reconnect
                      </Button>
                    )}
                    {a.connected && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => remove({
                          action: "disconnect",
                          id: a.id,
                          name: [names[a.channel], a.externalId, a.name].join(" · "),
                        })}
                      >
                        Disconnect
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </>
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
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => {
            setQuery("");
            setAccountId("all");
            setStatusFilter("all");
            setTrigger("all");
          }}>
            <X /> Clear filters
          </Button>
        )}
        {needsAccount && <Button onClick={connect}>Reconnect Instagram</Button>}
        <small aria-live="polite">
          {rows.length} of {rules.length}
        </small>
      </div>
      <Table className="records md:max-lg:[&_tr>*]:px-2!">
        <Columns labels={["Account", "Keyword", "Target", "Replies", "Status"]} />
        <TableBody>
          {rows.map(({ rule: r, name, status }) => (
            <TableRow key={r.id}>
              <TableCell>
                <span className="flex items-center gap-2">
                  <Icon channel="instagram" />
                  {name}
                </span>
              </TableCell>
              <TableCell>
                <Badge variant="secondary">
                  <code className="whitespace-normal wrap-anywhere">{commentTriggerLabel(r.keyword, r.trigger)}</code>
                </Badge>
              </TableCell>
              <TableCell>{r.mediaId || "All posts and Reels"}</TableCell>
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
                  remove={() => remove({ action: "delete", id: r.id, revision: r.revision, name: commentTriggerLabel(r.keyword, r.trigger) })}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!rows.length && <Empty>No matching rules.</Empty>}
    </>
  );
}
