"use client";
import { startTransition, useEffect, useMemo, useState, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import {
  CalendarDays,
  List,
  ChevronLeft,
  ChevronRight,
  Plus,
  ArrowRight,
  Send,
  Clock3,
  Image as ImageIcon,
  Video,
  Type,
  Globe2,
} from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { SidebarProvider } from "@/components/ui/sidebar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { MediaLibrary } from "./media-library";
import { Batch } from "./batch";
import { Analytics } from "./analytics";
import { AgentSetup } from "./agent-setup";
import { Artwork, Icon } from "./art";
import { Navigation, pageFromUrl, pageUrl, type Page } from "./navigation";
import {
  accountStatus,
  Accounts,
  Automations,
  RowActions,
  SearchBox,
  type Removal,
} from "./collections";
import { change, media, planner } from "./actions";
import { channels, type Channel, names, postLimit, plannerTabs as tabs } from "../lib/channels";
import type { Account, Post, Rule } from "../lib/schema";

type Tab = (typeof tabs)[number];

type Props = { accounts?: Account[]; readAt: number; rules?: Rule[]; email: string; base: string };
const dateLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
function localDate(d: Date) {
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function add(d: Date, n: number) {
  const day = new Date(d);
  day.setDate(day.getDate() + n);
  return day;
}
function unconfirmed(p: Post) {
  return p.status === "failed" && /uncertain|interrupted|missing receipt/i.test(p.error ?? "");
}

function AccountOption({ account }: { account: Account }) {
  return (
    <SelectItem value={account.id}>
      <span className="account-name">{account.name}</span>
      <span className="shrink-0">· {account.externalId}</span>
    </SelectItem>
  );
}

function AccountPicker({
  profiles,
  initial,
  onChange,
}: {
  profiles: Account[];
  initial?: string | null;
  onChange?: (id: string) => void;
}) {
  const [selected, setSelected] = useState(initial ?? "");
  const id = profiles.some((a) => a.id === selected) ? selected : "";
  return (
    <Field>
      <FieldLabel htmlFor="account-picker">Account</FieldLabel>
      <input type="hidden" name="accountId" value={id} />
      <Select
        value={id || "none"}
        disabled={!profiles.length}
        onValueChange={(value) => {
          const next = value === "none" ? "" : value;
          setSelected(next);
          onChange?.(next);
        }}
      >
        <SelectTrigger id="account-picker">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          <SelectGroup>
            <SelectItem value="none">Choose account</SelectItem>
            {profiles.map((a) => (
              <AccountOption key={a.id} account={a} />
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

function ruleMediaId(raw: string) {
  if (raw === "") return undefined;
  const id = raw.trim();
  return /^\d{1,50}$/.test(id) ? id : null;
}

function RuleTarget({
  profiles,
  rule,
  onTargetChange,
}: {
  profiles: Account[];
  rule?: Rule;
  onTargetChange: () => void;
}) {
  const [id, setId] = useState(rule?.accountId ?? (profiles.length === 1 ? profiles[0].id : ""));
  const [rawMediaId, setMediaId] = useState(rule?.mediaId ?? "");
  const mediaId = ruleMediaId(rawMediaId);
  const [result, setResult] = useState<Awaited<ReturnType<typeof media>>>();
  const [loading, setLoading] = useState(false);
  const chosen = useRef(id);
  const profile = profiles.find((a) => a.id === id);
  const inactive = profile && accountStatus(profile) !== "Connected";
  function selectMedia(value: string) {
    setMediaId(value);
    onTargetChange();
  }
  async function load() {
    setLoading(true);
    try {
      const response = await media(id);
      if (chosen.current === id) setResult(response);
    } catch {
      setResult({ error: "Could not load Instagram posts." });
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <AccountPicker
        profiles={profiles}
        initial={id}
        onChange={(next) => {
          chosen.current = next;
          setId(next);
          setResult(undefined);
          selectMedia("");
        }}
      />
      <label>
        Post or Reel media ID (optional)
        <Input
          name="mediaId"
          placeholder="All posts and Reels"
          value={rawMediaId}
          aria-invalid={mediaId === null}
          aria-describedby="media-scope"
          onChange={(e) => selectMedia(e.target.value)}
        />
      </label>
      {mediaId === null ? (
        <p id="media-scope" role="alert">
          Enter a numeric media ID or clear the field for all posts and Reels.
        </p>
      ) : (
        <small id="media-scope">
          {mediaId
            ? "Only media " + mediaId
            : "Enabling this rule covers all posts and Reels on this account."}
        </small>
      )}
      {inactive && <small>You can pause this rule. Reconnect the account to enable it.</small>}
      {id && !inactive && !result?.items && (
        <Button type="button" variant="link" disabled={loading} onClick={load}>
          {loading ? "Loading…" : "Browse recent posts and Reels"}
        </Button>
      )}
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.items &&
        (result.items.length ? (
          <Select
            value={mediaId === null ? "" : mediaId ? "media:" + mediaId : "all"}
            onValueChange={(value) => selectMedia(value === "all" ? "" : value.slice(6))}
          >
            <SelectTrigger aria-label="Recent Instagram media">
              <SelectValue placeholder="Choose media" />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectGroup>
                <SelectItem value="all">All posts and Reels</SelectItem>
                {mediaId && !result.items.some((m) => m.id === mediaId) && (
                  <SelectItem value={"media:" + mediaId}>Manual media ID · {mediaId}</SelectItem>
                )}
                {result.items.map((m) => (
                  <SelectItem key={m.id} value={"media:" + m.id}>
                    {dateLabel(new Date(m.timestamp))} · {m.caption?.slice(0, 55) || m.permalink} ·{" "}
                    {m.id}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <small>No recent posts or Reels found.</small>
        ))}
    </>
  );
}

export function Dashboard(props: Props) {
  const { accounts = [], rules, email, base, readAt } = props;
  const canAutomate = !!props.accounts && !!rules;
  const router = useRouter();
  const [page, setPage] = useState<Page>("Planner");
  const [tab, setTab] = useState<Tab>("Upcoming");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Date>();
  const [date, setDate] = useState<Date>();
  const [modal, setModal] = useState<"post" | "account" | "rule" | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [removal, setRemoval] = useState<Removal>();
  const [query, setQuery] = useState("");
  const [newest, setNewest] = useState(false);
  const [calendar, setCalendar] = useState(true);
  const [picking, setPicking] = useState(false);
  const [channel, setChannel] = useState<Channel>("instagram");
  const [editing, setEditing] = useState<Post>();
  const [destinations, setDestinations] = useState<Partial<Record<Channel, string>>>({});
  const [enabled, setEnabled] = useState(false);
  const [rule, setRule] = useState<Rule>();
  const [kind, setKind] = useState<Post["kind"]>("text");
  const [body, setBody] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [attach, setAttach] = useState(false);
  const [mode, setMode] = useState("schedule");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [requestId, setRequestId] = useState("");
  useEffect(() => {
    setDate(new Date());
    const flow = new URLSearchParams(location.search).get("connection");
    if (!flow) setPage(pageFromUrl());
    if (flow) {
      setPage("Accounts");
      setNotice(
        flow === "success"
          ? "Account connected."
          : flow === "setup"
            ? "Set the app ID and secret in your server environment, then restart Postdock."
            : flow === "renewal"
              ? "LinkedIn did not grant renewal. Your account is unchanged. Disconnect first to remove renewal."
              : "Connection failed. Check permissions and try again.",
      );
      history.replaceState(null, "", pageUrl("Accounts"));
    }
    function restore() {
      setPage(pageFromUrl());
      setFilter("");
      setQuery("");
      setSelected(undefined);
      setNotice("");
      setError("");
      setPicking(false);
      setModal(null);
      setRemoval(undefined);
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const monday = useMemo(() => date && add(date, -((date.getDay() + 6) % 7)), [date]);
  const accountsAvailable = !!props.accounts;
  const scope = useMemo(() => {
    if (!monday || page !== "Planner") return;
    const start = new Date(monday);
    start.setHours(0, 0, 0, 0);
    return {
      tab, query, newest, filter, accountsAvailable,
      day: selected && (selected.getDay() + 6) % 7,
      boundaries: Array.from({ length: 8 }, (_, i) => add(start, i)),
    };
  }, [monday, page, tab, query, newest, filter, selected, accountsAvailable]);
  const [cursor, setCursor] = useState<{ scope: typeof scope; offset: number }>();
  const offset = cursor && cursor.scope === scope ? cursor.offset : 0;
  const [result, setResult] = useState<{
    scope: typeof scope;
    offset: number;
    data: Awaited<ReturnType<typeof planner>>;
  }>();
  useEffect(() => {
    if (!scope) return;
    let current = true;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const data = await planner({ ...scope, offset }).catch(() => null);
        if (current) setResult({ scope, offset, data });
      });
    }, scope.query ? 180 : 0);
    return () => {
      clearTimeout(timer);
      current = false;
    };
  }, [scope, offset, readAt]);
  const data = result && result.scope === scope && result.offset === offset ? result.data : undefined;
  const missing = [
    !props.accounts && "accounts",
    data === null && "posts",
    !rules && "rules",
  ].filter(Boolean);
  const canPost = !!props.accounts && (scope ? !!data : result?.data !== null);
  const next = accounts.reduce((time, a) =>
    a.connected && a.expiresAt && +a.expiresAt > Date.now()
      ? Math.min(time, +a.expiresAt) : time, data?.next ?? Infinity);
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible") router.refresh();
    }
    const timer = Number.isFinite(next)
      ? setTimeout(refresh, Math.min(2e9, Math.max(5000, next - Date.now() + 2000)))
      : undefined;
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [data, next, router]);
  if (!date || !monday) return <Skeleton className="m-4 h-12" aria-label="Opening Postdock" />;
  const week = Array.from({ length: 7 }, (_, i) => add(monday, i));
  const active = accounts.filter((a) => accountStatus(a) === "Connected");
  const account = (id: string | null) => accounts.find((a) => a.id === id);
  const go = (value: Page) => {
    if (page !== value) history.pushState(null, "", pageUrl(value));
    setPage(value);
    setPicking(false);
    setQuery("");
    setSelected(undefined);
    setFilter("");
    setError("");
    setNotice("");
  };
  function show(type: typeof modal) {
    setError("");
    if (type && !modal) {
      const focused = document.activeElement;
      opener.current = focused instanceof HTMLElement ? focused : null;
    }
    setModal(type);
  }
  function choose(c: Channel) {
    setChannel(c);
    setAttach(false);
    setKind(c === "instagram" ? "image" : "text");
  }
  function compose(p?: Post) {
    choose(
      p?.channel ??
        account(filter)?.channel ??
        channels.find((c) => c === filter) ??
        active[0]?.channel ??
        "instagram",
    );
    if (p) setKind(p.kind);
    setBody(p?.body ?? "");
    setMediaUrl(p?.mediaUrl ?? "");
    setEditing(p);
    setAttach(!!p?.automation);
    setDestinations({});
    setRequestId(crypto.randomUUID());
    setMode("schedule");
    show("post");
  }
  function addAccount(c: Channel) {
    choose(c);
    show("account");
  }
  function automate(r?: Rule) {
    setRule(r);
    setRequestId(crypto.randomUUID());
    setEnabled(r?.enabled ?? false);
    show("rule");
  }
  const disabled = !props.accounts || (modal === "post" && !canPost) || (modal === "rule" && !canAutomate);
  async function mutate(action: string, data: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const issue = await change(action, data);
      if (issue) {
        setError(issue);
        return false;
      }
      if (action === "cancel") toast.success("Post cancelled");
      if (action === "delete") toast.success("Rule deleted");
      if (action === "disconnect") toast.success("Account disconnected");
      if (action === "rule") toast.success(enabled ? "Rule enabled" : "Rule saved as paused");
      if (action === "connect") toast.success("Account connected");
      show(null);
      return true;
    } catch {
      setError("Could not confirm this change. Reload to check its status.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function duplicate(p: Post) {
    if (unconfirmed(p) && !window.confirm(
      "This post may already be live. Have you checked the platform? Continuing creates a private draft only."
    )) return;
    const saved = await mutate("post", {
      channel: p.channel, kind: p.kind, body: p.body, mediaUrl: p.mediaUrl ?? undefined,
      accountId: active.find((a) => a.id === p.accountId)?.id,
      action: "draft", requestId: crypto.randomUUID(),
    });
    if (saved) {
      toast.success("Copied to drafts");
      go("Planner");
      setNewest(true);
      setTab("Drafts");
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const value = (key: string) => String(form.get(key) || "").trim() || undefined;
    if (busy || uploading || disabled) return;
    if (modal === "account") {
      if (await mutate("connect", { channel, token: value("token"), chatId: value("chatId") }))
        go("Accounts");
    } else if (modal === "rule") {
      if (!value("accountId")) return setError("Choose a connected Instagram account.");
      const mediaId = ruleMediaId(String(form.get("mediaId")));
      if (mediaId === null) return;
      if (
        await mutate("rule", {
          id: rule?.id,
          revision: rule?.revision,
          requestId: rule ? undefined : requestId,
          accountId: value("accountId"),
          keyword: value("keyword"),
          mediaId,
          profileWide: enabled && !mediaId,
          dm: value("dm"),
          reply: value("reply"),
          enabled,
        })
      )
        go("Automations");
    } else {
      const draft = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "draft";
      const time = !draft && mode === "schedule" && value("time");
      let scheduledAt;
      if (time) {
        const original = editing?.scheduledAt;
        // The local input hides seconds and cannot distinguish repeated DST hours.
        const instant = original && time === localDate(original) ? original : new Date(time);
        if (!Number.isFinite(+instant) || localDate(instant) !== time)
          return setError("This local time does not exist in your time zone. Choose another time.");
        scheduledAt = instant.toISOString();
      }
      if (
        await mutate("post", {
          id: editing?.id,
          revision: editing?.revision,
          accountId: value("accountId"),
          requestId: editing ? undefined : requestId,
          channel,
          body,
          kind,
          mediaUrl: value("mediaUrl"),
          automation: attach && !draft && channel === "instagram"
            ? { keyword: value("keyword"), reply: value("reply"), dm: value("dm"), enabled: true }
            : undefined,
          action: draft ? "draft" : mode,
          scheduledAt,
        })
      ) {
        toast.success(
          draft
            ? "Draft saved"
            : mode === "schedule"
              ? "Post scheduled"
              : "Post queued for delivery",
        );
        go("Planner");
        setNewest(draft);
        setTab(draft ? "Drafts" : "Upcoming");
        setDate(scheduledAt ? new Date(scheduledAt) : new Date());
      }
    }
  }
  const connected = active.filter((a) => a.channel === channel);
  const initialTime =
    editing?.scheduledAt ??
    (selected && selected > new Date() ? selected : new Date(Date.now() + 3600000));
  const max = postLimit(channel, kind);
  const preferredAccount = editing?.accountId ?? filter;
  const showWeek = tab === "Upcoming" && calendar;
  const confirmLabel =
    removal?.action === "cancel"
      ? "Cancel post"
      : removal?.action === "delete"
        ? "Delete rule"
        : "Disconnect";
  const retry = missing.length > 0 && (
    <div role="alert" className="flex items-center gap-3 border-b p-4">
      Could not load {missing.join(", ")}.
      <Button type="button" variant="outline" onClick={() => router.refresh()}>Retry</Button>
    </div>
  );
  return (
    <SidebarProvider>
      <Toaster position="bottom-center" />
      <Navigation
        page={page}
        email={email}
        active={props.accounts && active}
        selectedChannel={page === "Planner" ? filter : ""}
        go={go}
        blocked={!!modal || !!removal || busy || picking}
        count={
          page === "Planner"
            ? data?.total
            : page === "Automations"
              ? rules?.length
              : page === "Accounts"
                ? props.accounts?.length
                : undefined
        }
        actions={{
          Planner: { label: "New post", disabled: !canPost, run: () => compose() },
          Accounts: { label: "Add account", disabled: !props.accounts, run: () => addAccount("instagram") },
          Automations: { label: "New rule", disabled: !canAutomate, run: () => automate() },
        }}
        selectChannel={(c) => {
          if (!active.some((a) => a.channel === c)) return addAccount(c);
          go("Planner");
          setFilter(c);
        }}
      >
        <main className="min-w-0">
          {retry}
          {notice && (
            <p className="border-b p-4" role="status">
              {notice}
            </p>
          )}
          {error && !modal && (
            <p className="border-b p-4" role="alert">
              {error}
            </p>
          )}
          {page === "Planner" && data !== null && (
            <Tabs
              value={tab}
              onValueChange={(t) => {
                setTab(t as Tab);
                setNewest(t !== "Upcoming");
                setSelected(undefined);
              }}
              className="gap-0"
            >
              <div className="overflow-x-auto border-b px-2 py-1 sm:px-4">
                <TabsList variant="line" aria-label="Post status">
                  {tabs.map((t) => (
                    <TabsTrigger key={t} value={t}>
                      {t}
                      <small>{data?.counts[t] ?? "…"}</small>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <TabsContent value={tab} key={tab}>
                <div className="tools">
                  <SearchBox query={query} change={(v) => setQuery(v.slice(0, 8192))} placeholder="Search posts" />
                  <Select
                    value={filter || "all"}
                    onValueChange={(v) => setFilter(v === "all" ? "" : v)}
                  >
                    <SelectTrigger aria-label="Filter by account">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start">
                      <SelectGroup>
                        <SelectItem value="all">All accounts</SelectItem>
                      </SelectGroup>
                      {channels.map((c) => (
                        <SelectGroup key={c}>
                          <SelectLabel>{names[c]}</SelectLabel>
                          <SelectItem value={c}>All {names[c]}</SelectItem>
                          {accounts
                            .filter((a) => a.channel === c)
                            .map((a) => (
                              <AccountOption key={a.id} account={a} />
                            ))}
                        </SelectGroup>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={newest ? "new" : "old"}
                    onValueChange={(v) => setNewest(v === "new")}
                  >
                    <SelectTrigger aria-label="Sort posts">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start">
                      <SelectGroup>
                        <SelectItem value="old">Oldest first</SelectItem>
                        <SelectItem value="new">Newest first</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Batch accounts={active} onDone={() => {
                    go("Planner");
                    setTab("Upcoming");
                    setNewest(false);
                  }} />
                  {tab === "Upcoming" && (
                    <div className="ml-auto flex gap-1">
                      <Button
                        size="icon"
                        variant={calendar ? "secondary" : "ghost"}
                        aria-label="Calendar view"
                        aria-pressed={calendar}
                        onClick={() => setCalendar(true)}
                      >
                        <CalendarDays />
                      </Button>
                      <Button
                        size="icon"
                        variant={!calendar ? "secondary" : "ghost"}
                        aria-label="List view"
                        aria-pressed={!calendar}
                        onClick={() => {
                          setCalendar(false);
                          setSelected(undefined);
                        }}
                      >
                        <List />
                      </Button>
                    </div>
                  )}
                </div>
                {showWeek && (
                  <section className="border-b px-3 py-3 sm:px-5">
                    <div className="mb-3 flex flex-wrap items-center gap-1">
                      <Button
                        size="icon-sm"
                        variant="outline"
                        aria-label="Previous week"
                        onClick={() => {
                          setDate(add(date, -7));
                          setSelected(undefined);
                        }}
                      >
                        <ChevronLeft />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="outline"
                        aria-label="Next week"
                        onClick={() => {
                          setDate(add(date, 7));
                          setSelected(undefined);
                        }}
                      >
                        <ChevronRight />
                      </Button>
                      <Popover open={picking} onOpenChange={setPicking}>
                        <PopoverTrigger asChild>
                          <Button aria-label="Jump to date" variant="ghost" size="sm">
                            {date.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0" align="start">
                          <Calendar
                            mode="single"
                            weekStartsOn={1}
                            defaultMonth={date}
                            selected={selected}
                            onSelect={(d) => {
                              if (d) {
                                d.setHours(date.getHours(), date.getMinutes());
                                setDate(d);
                              }
                              setSelected(d);
                              setPicking(false);
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDate(new Date());
                          setSelected(undefined);
                        }}
                      >
                        Today
                      </Button>
                      <small className="ml-auto hidden items-center gap-1 sm:flex">
                        <Globe2 className="size-3" />
                        {Intl.DateTimeFormat().resolvedOptions().timeZone}
                      </small>
                    </div>
                    <div className="week">
                      {week.map((d, i) => {
                        const today = d.toDateString() === new Date().toDateString(),
                          chosen = selected?.toDateString() === d.toDateString();
                        const count = data?.days[i];
                        return (
                          <Button
                            variant="ghost"
                            key={+d}
                            aria-label={
                              d.toLocaleDateString("en-US", { dateStyle: "full" }) +
                              ", " +
                              (count ?? "Loading") +
                              " upcoming"
                            }
                            aria-pressed={chosen}
                            aria-current={today ? "date" : undefined}
                            onClick={() => setSelected(chosen ? undefined : d)}
                          >
                            <small>{d.toLocaleDateString("en-US", { weekday: "short" })}</small>
                            <b>{d.getDate()}</b>
                            {!!count && <i />}
                          </Button>
                        );
                      })}
                    </div>
                    {selected && (
                      <div className="mt-2 flex items-center gap-2">
                        {dateLabel(selected)}
                        <Button variant="link" onClick={() => setSelected(undefined)}>
                          Show all
                        </Button>
                      </div>
                    )}
                  </section>
                )}
                {!data ? (
                  <Skeleton className="m-4 h-12" aria-label="Loading posts" />
                ) : !data.rows.length ? (
                  query.trim() ? (
                    <Empty>
                      No matching posts.
                      <Button variant="outline" onClick={() => setQuery("")}>
                        Clear search
                      </Button>
                    </Empty>
                  ) : (
                    <Empty className="min-h-[45vh]">
                      <EmptyHeader>
                        <Artwork />
                        <EmptyTitle>
                          {tab === "Upcoming"
                            ? selected
                              ? "No posts on " + dateLabel(selected)
                              : "No upcoming posts"
                            : "No " + tab.toLowerCase() + (tab === "Drafts" ? "" : " posts")}
                        </EmptyTitle>
                        <EmptyDescription>
                          {tab === "Upcoming"
                            ? "Schedule a post to see it here."
                            : tab === "Drafts"
                              ? "Save a draft to finish it later."
                              : tab === "Failed"
                                ? "Posts with delivery problems will appear here."
                                : tab === "Cancelled"
                                  ? "Posts you cancel will appear here."
                                  : "Posts appear here after the platform confirms delivery."}
                        </EmptyDescription>
                      </EmptyHeader>
                      {(tab === "Upcoming" || tab === "Drafts") && (
                        <Button disabled={!canPost} onClick={() => compose()}>
                          <Plus />
                          Create post
                        </Button>
                      )}
                    </Empty>
                  )
                ) : (
                  <div className="posts">
                    {data.rows.map((p) => (
                      <article
                        key={p.id}
                        className="flex items-start gap-3 border-b px-4 py-4 hover:bg-muted/40 sm:px-6"
                      >
                        <Icon channel={p.channel} />
                        <div className="min-w-0 flex-1 wrap-anywhere">
                          <b>
                            {account(p.accountId)?.name ?? names[p.channel]} · {p.kind}
                          </b>
                          <small>
                            <span className="status" data-state={p.status}>
                              {unconfirmed(p)
                                ? "Unconfirmed"
                                : p.status}
                            </span>{" "}
                            {(p.scheduledAt ?? p.updatedAt).toLocaleString()}
                            {p.remoteId && " · ID " + p.remoteId}
                            {p.status === "failed" && " · Post " + p.id}
                          </small>
                          <p>{p.body}</p>
                          {p.mediaUrl && <small>{p.mediaUrl}</small>}
                          {p.automation && p.status === "scheduled" && (
                            <small>After publication · Reply rule for “{p.automation.keyword}”</small>
                          )}
                          {p.retryAt ? (
                            <small>
                              {p.error} Retry {p.retryCount} at {p.retryAt.toLocaleString()}
                            </small>
                          ) : (
                            p.error && <p role="alert">{p.error}</p>
                          )}
                          {!p.commentId && ["failed", "published", "cancelled"].includes(p.status) && (
                            <Button variant="outline" size="sm" className="mt-2" disabled={busy || !canPost}
                              onClick={() => duplicate(p)}>
                              Copy to draft
                            </Button>
                          )}
                        </div>
                        {["draft", "scheduled"].includes(p.status) && (
                          <RowActions
                            kind="post"
                            edit={!canPost || p.commentId ? undefined : () => compose(p)}
                            remove={() => setRemoval({ action: "cancel", id: p.id, revision: p.revision, name: p.body })}
                          />
                        )}
                      </article>
                    ))}
                  </div>
                )}
                {data && data.total > data.pageSize && (
                  <nav aria-label="Post pages" className="flex items-center justify-center gap-3 py-4">
                    <Button
                      variant="outline" size="sm" disabled={!data.start}
                      onClick={() => setCursor({ scope, offset: data.start - data.pageSize })}
                    >
                      Previous
                    </Button>
                    <small>{data.start + 1}–{data.start + data.rows.length} of {data.total}</small>
                    <Button
                      variant="outline" size="sm" disabled={data.start + data.rows.length >= data.total}
                      onClick={() => setCursor({ scope, offset: data.start + data.pageSize })}
                    >
                      Next
                    </Button>
                  </nav>
                )}
              </TabsContent>
            </Tabs>
          )}
          {page === "Accounts" && props.accounts && (
            <Accounts accounts={accounts} connect={addAccount} remove={setRemoval} />
          )}
          {page === "Automations" && rules && (
            <Automations accounts={accounts} rules={rules} edit={canAutomate ? automate : undefined} remove={setRemoval} />
          )}
          {page === "Analytics" && props.accounts && <Analytics accounts={accounts} />}
          {page === "MCP server" && <AgentSetup base={base} />}
        </main>
      </Navigation>

      <AlertDialog
        open={!!removal}
        onOpenChange={(v) => {
          if (!v) setRemoval(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmLabel}?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {removal?.name.slice(0, 120)}
              {removal && removal.name.length > 120 ? "…" : ""}
              {removal?.action === "disconnect"
                ? " — This cancels queued posts and pauses its rules. In-flight posts may still publish."
                : removal?.action === "delete"
                  ? " — This permanently removes the reply rule."
                  : " — This post will move to Cancelled."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy || (removal?.action === "cancel" ? !data : removal?.action === "delete" ? !rules : !props.accounts)}
              onClick={() => {
                if (removal) void mutate(removal.action, {
                  id: removal.id,
                  revision: removal.action === "disconnect" ? undefined : removal.revision,
                });
              }}
            >
              {confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {modal && (
        <Sheet
          open
          onOpenChange={(v) => {
            if (!v && !busy) show(null);
          }}
        >
          <SheetContent
            className="editor"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target = opener.current?.isConnected
                ? opener.current
                : document.getElementById("workspace-search");
              target?.focus();
            }}
            showCloseButton={!busy}
            onInteractOutside={(e) => e.preventDefault()}
          >
            <SheetHeader>
              <SheetTitle>
                {modal === "post"
                  ? editing
                    ? "Edit post"
                    : "New post"
                  : modal === "account"
                    ? "Connect account"
                    : rule
                      ? "Edit rule"
                      : "New reply rule"}
              </SheetTitle>
              <SheetDescription>
                {modal === "rule"
                  ? "Reply to new top-level Instagram comments."
                  : modal === "post"
                    ? "Choose a destination or keep your draft private."
                    : "Choose the platform you want to connect."}
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={submit}>
              {disabled && retry}
              <FieldGroup>
                {modal !== "rule" && (
                  <div className="platforms">
                    {channels.map((c) => (
                      <Button
                        variant="outline"
                        type="button"
                        aria-pressed={channel === c}
                        key={c}
                        onClick={channel === c ? undefined : () => choose(c)}
                      >
                        <Icon channel={c} />
                        {names[c]}
                      </Button>
                    ))}
                  </div>
                )}
                {modal === "account" && (
                  <div key={channel} className="grid gap-4">
                    {channel !== "telegram" && (
                      <>
                        <Button asChild size="lg">
                          <a href={"/api/connect/" + channel}>
                            Continue with {names[channel]}
                            <ArrowRight />
                          </a>
                        </Button>
                        <p>Or use an existing access token.</p>
                      </>
                    )}
                    <label>
                      {channel === "telegram" ? "Bot token" : names[channel] + " token"}
                      <Input type="password" name="token" autoComplete="off" required />
                    </label>
                    {channel === "telegram" && (
                      <label>
                        Chat ID or @channel
                        <Input required name="chatId" />
                      </label>
                    )}
                    <p>Postdock checks the profile and encrypts the token before saving it.</p>
                  </div>
                )}
                {modal === "rule" && (
                  <>
                    <RuleTarget
                      profiles={accounts.filter(
                        (a) =>
                          a.channel === "instagram" &&
                          (a.id === rule?.accountId || accountStatus(a) === "Connected"),
                      )}
                      rule={rule}
                      onTargetChange={() => setEnabled(false)}
                    />
                    {!active.some((a) => a.channel === "instagram") && (
                      <Button type="button" variant="link" onClick={() => addAccount("instagram")}>
                        Connect Instagram
                      </Button>
                    )}
                    <label>
                      Keyword
                      <Input
                        name="keyword"
                        required
                        placeholder="Link"
                        defaultValue={rule?.keyword}
                      />
                    </label>
                    <small>Matches any part of a comment. Use * for all comments.</small>

                    <label>
                      Public reply
                      <Textarea name="reply" defaultValue={rule?.reply ?? ""} />
                    </label>
                    <label>
                      Private message
                      <Textarea name="dm" defaultValue={rule?.dm ?? ""} />
                    </label>
                    <Field orientation="horizontal">
                      <Switch
                        id="enabled"
                        aria-describedby="media-scope"
                        checked={enabled}
                        onCheckedChange={setEnabled}
                      />
                      <FieldLabel htmlFor="enabled">Enable for new comments</FieldLabel>
                    </Field>
                  </>
                )}
                {modal === "post" && (
                  <>
                    {connected.length || !props.accounts ? (
                      <AccountPicker
                        key={channel}
                        profiles={connected}
                        initial={
                          destinations[channel] ??
                          (preferredAccount || (connected.length === 1 ? connected[0].id : ""))
                        }
                        onChange={(id) => {
                          setAttach(false);
                          setDestinations({ ...destinations, [channel]: id });
                        }}
                      />
                    ) : (
                      <p>
                        Connect {names[channel]} in Accounts to publish. You can save a draft now.
                      </p>
                    )}
                    <label>
                      Post content
                      <Textarea
                        rows={5}
                        name="body"
                        required
                        placeholder="What’s on your mind?"
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                      />
                    </label>
                    <div className="types">
                      {(["text", "image", "video"] as const).map((k) => {
                        const Glyph = k === "text" ? Type : k === "image" ? ImageIcon : Video;
                        return channel === "linkedin" && k !== "text" ? null : (
                          <Button
                            variant="outline"
                            type="button"
                            key={k}
                            aria-pressed={kind === k}
                            onClick={() => setKind(k)}
                          >
                            <Glyph />
                            {channel === "instagram" && k === "video" ? "Reel" : k}
                          </Button>
                        );
                      })}
                      <small>
                        {body.length} / {max}
                      </small>
                    </div>
                    {kind !== "text" && (
                      <label>
                        Public {kind} URL
                        <Input
                          name="mediaUrl"
                          disabled={uploading}
                          type="url"
                          placeholder="https://"
                          value={mediaUrl}
                          onChange={(e) => setMediaUrl(e.target.value)}
                        />
                      </label>
                    )}
                    {(kind === "image" || kind === "video") && (
                      <MediaLibrary key={kind} kind={kind} mediaUrl={mediaUrl}
                        onChange={setMediaUrl} onBusy={setUploading} />
                    )}
                    {channel === "instagram" && (
                      <>
                        <Field orientation="horizontal">
                          <Switch id="attach" checked={attach} onCheckedChange={setAttach} />
                          <FieldLabel htmlFor="attach">Enable replies when this post publishes</FieldLabel>
                        </Field>
                        {attach && (
                          <div className="grid gap-3 rounded-lg border p-3">
                            <small>Turn off replies to save as a draft. Only new top-level comments on this post. Enter * for every comment. Add a reply, a DM or both.</small>
                            <label>
                              Comment keyword
                              <Input name="keyword" required maxLength={100} defaultValue={editing?.automation?.keyword} />
                            </label>
                            <label>
                              Public reply
                              <Textarea name="reply" maxLength={1000} defaultValue={editing?.automation?.reply} />
                            </label>
                            <label>
                              Private message
                              <Textarea name="dm" maxLength={1000} defaultValue={editing?.automation?.dm} />
                            </label>
                          </div>
                        )}
                      </>
                    )}
                    {body.trim() && (
                      <details className="rounded-lg border p-3">
                        <summary>Preview on {names[channel]}</summary>
                        <div className="mt-3 flex gap-3">
                          <Icon channel={channel} />
                          <p className="whitespace-pre-wrap wrap-anywhere">{body}</p>
                        </div>
                      </details>
                    )}
                    <div className="modes">
                      <Button
                        variant="outline"
                        type="button"
                        aria-pressed={mode === "schedule"}
                        onClick={() => setMode("schedule")}
                      >
                        <Clock3 />
                        Schedule
                      </Button>
                      <Button
                        variant="outline"
                        type="button"
                        aria-pressed={mode === "publish"}
                        onClick={() => setMode("publish")}
                      >
                        <Send />
                        Publish now
                      </Button>
                    </div>
                    <label hidden={mode !== "schedule"}>
                      Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                      <Input
                        type="datetime-local"
                        disabled={mode !== "schedule"}
                        name="time"
                        defaultValue={localDate(initialTime)}
                      />
                    </label>
                  </>
                )}
              </FieldGroup>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {error}{" "}
                    {((modal === "post" && editing) || (modal === "rule" && rule)) && (
                      <a href={pageUrl(page)} target="_blank" rel="noopener noreferrer">
                        Review latest in a new tab
                      </a>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <footer>
                {modal === "post" && (
                  <Button disabled={busy || uploading || disabled || attach} variant="outline" type="submit" value="draft">
                    Save draft
                  </Button>
                )}
                <Button type="submit" disabled={busy || uploading || disabled || (modal === "post" && !connected.length)}>
                  {busy && <Spinner />}
                  {busy
                    ? "Saving…"
                    : modal === "account"
                      ? "Connect"
                      : modal === "rule"
                        ? "Save rule"
                        : mode === "publish"
                          ? "Publish now"
                          : "Schedule post"}
                </Button>
              </footer>
            </form>
          </SheetContent>
        </Sheet>
      )}
    </SidebarProvider>
  );
}
