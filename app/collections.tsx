import { Fragment, useState } from "react";
import { ChevronDown, Ellipsis, Plus, Search, SquarePen, Trash2, X } from "lucide-react";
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
  remove,
}: {
  kind: "rule" | "post";
  edit?: () => void;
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
            Edit {kind}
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
  connect: (c: Channel) => void;
  remove: (r: Removal) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Channel[]>([]);
  const rows = channels
    .map((c) => {
      const all = accounts.filter((a) => a.channel === c);
      const profiles = all.filter(
        (a) =>
          (!filter || accountStatus(a) === filter) &&
          [a.name, a.externalId, names[c]]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      );
      return {
        c,
        profiles,
        empty:
          !all.length &&
          (!filter || filter === "Disconnected") &&
          names[c].toLowerCase().includes(query.trim().toLowerCase()),
      };
    })
    .filter((r) => r.empty || r.profiles.length);
  return (
    <>
      <div className="tools">
        <SearchBox
          placeholder="Search accounts"
          query={query}
          change={(v) => {
            setQuery(v);
            setCollapsed([]);
          }}
        />
        <Select
          value={filter || "all"}
          onValueChange={(value) => {
            setFilter(value === "all" ? "" : value);
            setCollapsed([]);
          }}
        >
          <SelectTrigger aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              <SelectItem value="all">All statuses</SelectItem>
              {["Connected", "Expired", "Disconnected"].map((status) => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <Table className="records">
        <Columns labels={["Platform", "Profiles", "Status"]} />
        <TableBody>
          {rows.map(({ c, profiles }) => {
            const expanded = !collapsed.includes(c);
            const count = profiles.filter((a) => accountStatus(a) === "Connected").length;
            return (
              <Fragment key={c}>
                <TableRow className="platform-row">
                  <TableCell>
                    {profiles.length ? (
                      <Button
                        variant="ghost"
                        className="-ml-2"
                        aria-expanded={expanded}
                        onClick={() =>
                          setCollapsed(
                            expanded ? [...collapsed, c] : collapsed.filter((v) => v !== c),
                          )
                        }
                      >
                        <Icon channel={c} />
                        {names[c]}
                        <ChevronDown className={expanded ? "" : "-rotate-90"} />
                      </Button>
                    ) : (
                      <span className="flex items-center gap-2 font-medium">
                        <Icon channel={c} />
                        {names[c]}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {profiles.length}
                    <span className="sm:hidden">
                      {" "}
                      {profiles.length === 1 ? "profile" : "profiles"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {!profiles.length
                        ? "Not connected"
                        : count === profiles.length
                          ? "Connected"
                          : count + " active"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Button variant="outline" size="sm" onClick={() => connect(c)}>
                      <Plus />
                      Connect
                    </Button>
                  </TableCell>
                </TableRow>
                {expanded &&
                  profiles.map((a) => (
                    <TableRow key={a.id} className="profile-row">
                      <TableCell>
                        <div className="pl-5">
                          {a.name}
                          <small className="block font-mono">{a.externalId}</small>
                        </div>
                      </TableCell>
                      <TableCell>
                        {a.expiresAt && (
                          <small>
                            {accountStatus(a) === "Expired" ? "Expired" : "Expires"}{" "}
                            {a.expiresAt.toLocaleString()}
                          </small>
                        )}
                        {a.refreshFailedAt && (
                          <small className="block text-destructive">
                            Renewal failed {a.refreshFailedAt.toLocaleString()}
                          </small>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="status" data-state={accountStatus(a)}>
                          {accountStatus(a)}
                        </span>
                      </TableCell>
                      <TableCell>
                        {(accountStatus(a) !== "Connected" || a.refreshFailedAt) && (
                          <Button variant="outline" size="sm" onClick={() => connect(c)}>
                            Reconnect
                          </Button>
                        )}
                        {a.connected && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => remove({ action: "disconnect", id: a.id, name: a.name })}
                          >
                            Disconnect
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && <Empty>No matching platforms or profiles.</Empty>}
    </>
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
  const profiles = accounts.filter((a) => a.channel === "instagram");
  const needsAccount = connect && !profiles.some((a) => accountStatus(a) === "Connected");
  if (!rules.length)
    return (
      <Empty className="min-h-[62vh]">
        <EmptyHeader>
          <Artwork replies />
          <EmptyTitle>No reply rules yet</EmptyTitle>
          <EmptyDescription>Reply to new Instagram comments by keyword.</EmptyDescription>
        </EmptyHeader>
        {needsAccount ? (
          <Button onClick={connect}>
            <Icon channel="instagram" />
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
  const rows = rules
    .map((rule) => {
      const account = accounts.find((a) => a.id === rule.accountId);
      return { rule, name: account?.name ?? rule.accountId, status: ruleStatus(rule, account) };
    })
    .filter(({ rule: r, name }) =>
      [name, r.keyword, r.mediaId || "All posts and Reels", r.dm, r.reply]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  return (
    <>
      <div className="tools">
        <SearchBox placeholder="Search rules" query={query} change={setQuery} />
        {needsAccount && <Button onClick={connect}>Reconnect Instagram</Button>}
        <small>
          {rows.length} of {rules.length}
        </small>
      </div>
      <Table className="records">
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
                  <code className="whitespace-normal wrap-anywhere">{r.keyword}</code>
                </Badge>
              </TableCell>
              <TableCell>{r.mediaId || "All posts and Reels"}</TableCell>
              <TableCell>
                {r.reply && (
                  <p>
                    <small>Public · </small>
                    {r.reply}
                  </p>
                )}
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
                  remove={() => remove({ action: "delete", id: r.id, revision: r.revision, name: r.keyword })}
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
