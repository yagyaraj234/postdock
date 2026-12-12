"use client";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Globe2,
  LogOut,
  UsersRound,
  Zap,
  Unplug,
  X,
  ArrowRight,
  Copy,
  Check,
  SlidersHorizontal,
  Plug,
  SquarePen,
  Trash2,
  Send,
  Clock3,
  Image as ImageIcon,
  Video,
  Type,
} from "lucide-react";
import { Brand, Artwork, Icon, ThemeToggle } from "./art";
import { signOut, change, media } from "./actions";
import { channels, type Channel, names, limits } from "../lib/channels";
import type { Account, Post, Rule } from "../lib/schema";

const pages = { Planner: CalendarDays, Automations: Zap, Accounts: UsersRound, "MCP server": Plug };
const tabs = ["Upcoming", "Drafts", "Published", "Failed", "Cancelled"] as const;
type Tab = (typeof tabs)[number];
type Page = keyof typeof pages;
type Props = { accounts: Account[]; posts: Post[]; rules: Rule[]; email: string; base: string };
const dateLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
function localDate(d: Date) {
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function add(d: Date, n: number) {
  const day = new Date(d);
  day.setDate(day.getDate() + n);
  return day;
}
function available(a: Account) {
  return a.connected && (!a.expiresAt || a.expiresAt > new Date());
}
function tabFor(p: Post): Tab {
  return p.status === "scheduled" || p.status === "sending"
    ? "Upcoming"
    : p.status === "draft"
      ? "Drafts"
      : p.status === "failed"
        ? "Failed"
        : p.status === "cancelled"
          ? "Cancelled"
          : "Published";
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
  const [mediaId, setMediaId] = useState(rule?.mediaId ?? "");
  const [result, setResult] = useState<Awaited<ReturnType<typeof media>>>();
  const [loading, setLoading] = useState(false);
  const chosen = useRef(id);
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
      <label>
        Account
        <select
          name="accountId"
          value={id}
          required
          onChange={(e) => {
            chosen.current = e.target.value;
            setId(e.target.value);
            setResult(undefined);
            selectMedia("");
          }}
        >
          <option value="">Choose account</option>
          {profiles.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.externalId}
            </option>
          ))}
        </select>
      </label>
      <label>
        Post or Reel media ID (optional)
        <input
          name="mediaId"
          placeholder="All posts and Reels"
          value={mediaId}
          onChange={(e) => selectMedia(e.target.value)}
        />
      </label>
      {id && !result?.items && (
        <button type="button" className="link" disabled={loading} onClick={load}>
          {loading ? "Loading…" : "Browse recent posts and Reels"}
        </button>
      )}
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.items &&
        (result.items.length ? (
          <select
            aria-label="Recent Instagram media"
            onChange={(e) => selectMedia(e.target.value)}
            value={mediaId}
          >
            <option value="">All posts and Reels</option>
            {mediaId && !result.items.some((m) => m.id === mediaId) && (
              <option value={mediaId}>Manual media ID · {mediaId}</option>
            )}
            {result.items.map((m) => (
              <option key={m.id} value={m.id}>
                {dateLabel(new Date(m.timestamp))} · {m.caption?.slice(0, 55) || m.permalink} ·{" "}
                {m.id}
              </option>
            ))}
          </select>
        ) : (
          <small>No recent posts or Reels found.</small>
        ))}
    </>
  );
}

export function Dashboard({ accounts, posts, rules, email, base }: Props) {
  const router = useRouter();
  const [page, setPage] = useState<Page>("Planner");
  const [tab, setTab] = useState<Tab>("Upcoming");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Date>();
  const [date, setDate] = useState<Date>();
  const [modal, setModal] = useState<"post" | "account" | "rule" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [channel, setChannel] = useState<Channel>("instagram");
  const [editing, setEditing] = useState<Post>();
  const [enabled, setEnabled] = useState(false);
  const [rule, setRule] = useState<Rule>();
  const [kind, setKind] = useState("text");
  const [body, setBody] = useState("");
  const [mode, setMode] = useState("schedule");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [requestId, setRequestId] = useState("");
  useEffect(() => {
    setDate(new Date());
    const flow = new URLSearchParams(location.search).get("connection");
    if (flow) {
      setPage("Accounts");
      setNotice(
        flow === "success"
          ? "Account connected."
          : flow === "setup"
            ? "Set the app ID and secret in your server environment, then restart Postline."
            : "Connection failed. Check permissions and try again.",
      );
      history.replaceState(null, "", "/");
    }
  }, []);
  useEffect(() => {
    if (modal) dialog.current?.showModal();
  }, [modal]);
  const upcoming = posts.filter((p) => tabFor(p) === "Upcoming");
  const next = upcoming.reduce((t, p) => Math.min(t, +(p.retryAt ?? p.scheduledAt!)), Infinity);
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
  }, [posts, next, router]);
  if (!date) return <div className="loading">Opening Postline…</div>;
  const start = add(date, -((date.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => add(start, i));
  const active = accounts.filter(available);
  const account = (id: string | null) => accounts.find((a) => a.id === id);
  const filtered = posts.filter((p) => !filter || filter === p.accountId || filter === p.channel);
  const rows = filtered.filter(
    (p) =>
      tabFor(p) === tab &&
      (tab !== "Upcoming" ||
        !selected ||
        p.scheduledAt?.toDateString() === selected.toDateString()),
  );
  if (tab === "Upcoming") rows.sort((a, b) => +a.scheduledAt! - +b.scheduledAt!);
  const go = (value: Page) => {
    setPage(value);
    setError("");
    setNotice("");
  };
  function show(type: typeof modal) {
    setError("");
    setModal(type);
  }
  function choose(c: Channel) {
    setChannel(c);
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
    setEditing(p);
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
    setEnabled(r?.enabled ?? false);
    show("rule");
  }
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
      show(null);
      return true;
    } catch {
      setError("Could not confirm this change. Reload to check its status.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const value = (key: string) => String(form.get(key) || "").trim() || undefined;
    if (modal === "account") {
      if (await mutate("connect", { channel, token: value("token"), chatId: value("chatId") }))
        go("Accounts");
    } else if (modal === "rule") {
      await mutate("rule", {
        id: rule?.id,
        accountId: value("accountId"),
        keyword: value("keyword"),
        mediaId: value("mediaId"),
        dm: value("dm"),
        reply: value("reply"),
        enabled: form.has("enabled"),
      });
    } else {
      const draft = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "draft";
      const scheduledAt =
        !draft && mode === "schedule" && value("time")
          ? new Date(value("time")!).toISOString()
          : undefined;
      if (
        await mutate("post", {
          id: editing?.id,
          accountId: value("accountId"),
          requestId,
          channel,
          body,
          kind,
          mediaUrl: value("mediaUrl"),
          action: draft ? "draft" : mode,
          scheduledAt,
        })
      ) {
        go("Planner");
        setSelected(undefined);
        setFilter("");
        setTab(draft ? "Drafts" : "Upcoming");
        setDate(scheduledAt ? new Date(scheduledAt) : new Date());
      }
    }
  }
  const connected = active.filter((a) => a.channel === channel);
  const initialTime =
    editing?.scheduledAt ??
    (selected && selected > new Date() ? selected : new Date(Date.now() + 3600000));
  const max = channel === "telegram" && kind !== "text" ? 1024 : limits[channel];
  const url = base + "/mcp";
  const accountSelect = (list: Account[], id?: string | null) => (
    <label>
      Account
      <select
        name="accountId"
        key={channel}
        defaultValue={
          list.some((a) => a.id === id) ? id! : !id && list.length === 1 ? list[0].id : ""
        }
      >
        <option value="">Choose account</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} · {a.externalId}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="shell">
      <aside>
        <Brand />
        <nav aria-label="Workspace">
          {(Object.keys(pages) as Page[]).map((item) => {
            const Symbol = pages[item];
            return (
              <button
                key={item}
                aria-current={page === item ? "page" : undefined}
                aria-label={item}
                title={item}
                onClick={() => {
                  go(item);
                  setFilter("");
                }}
              >
                <Symbol />
                <span>{item}</span>
              </button>
            );
          })}
        </nav>
        <div className="cap">Channels</div>
        {channels.map((c) => {
          const count = active.filter((a) => a.channel === c).length;
          return (
            <button
              key={c}
              className="channel"
              aria-label={count ? "Filter by " + names[c] : "Connect " + names[c]}
              aria-pressed={count ? page === "Planner" && filter === c : undefined}
              onClick={() => {
                if (!count) addAccount(c);
                else {
                  go("Planner");
                  setFilter(c);
                  setSelected(undefined);
                }
              }}
            >
              <Icon channel={c} />
              {names[c]}
              <span className="end">{count || <Plus />}</span>
            </button>
          );
        })}
        <div className="profile">
          <span title={email}>{email[0].toUpperCase()}</span>
          <div>
            Personal<small>{email}</small>
          </div>
          <ThemeToggle />
          <form action={signOut}>
            <button aria-label="Sign out" title="Sign out">
              <LogOut />
            </button>
          </form>
        </div>
      </aside>
      <main className="main" key={page}>
        <section className="content">
          <div className="heading">
            <div>
              <h1>{page}</h1>
              {page === "Planner" && (
                <p className="timezone">
                  <Globe2 />
                  {Intl.DateTimeFormat().resolvedOptions().timeZone}
                </p>
              )}
              {page === "Accounts" && (
                <p>
                  Connect multiple profiles per channel. Reconnect a profile to renew its access.
                </p>
              )}
              {page === "Automations" && (
                <p>Reply to new Instagram comments publicly or by private message.</p>
              )}
              {page === "MCP server" && (
                <p>Give trusted agents access to your accounts, posts and Instagram rules.</p>
              )}
            </div>
            {page === "Planner" ? (
              <button className="primary" onClick={() => compose()}>
                <Plus />
                New post
              </button>
            ) : page === "Accounts" ? (
              <button className="primary" onClick={() => addAccount("instagram")}>
                <Plus />
                Add account
              </button>
            ) : page === "Automations" ? (
              <button className="primary" onClick={() => automate()}>
                <Plus />
                New rule
              </button>
            ) : null}
          </div>
          {notice && <p role="status">{notice}</p>}
          {error && !modal && <p role="alert">{error}</p>}
          {page === "Planner" && (
            <>
              <div className="tabs" role="group" aria-label="Post status">
                {tabs.map((t) => (
                  <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
                    {t}
                    <small>{filtered.filter((p) => tabFor(p) === t).length}</small>
                  </button>
                ))}
              </div>
              <div className="toolbar">
                {tab === "Upcoming" ? (
                  <>
                    <div className="arrows">
                      <button
                        aria-label="Previous week"
                        onClick={() => {
                          setDate(add(date, -7));
                          setSelected(undefined);
                        }}
                      >
                        <ChevronLeft />
                      </button>
                      <button
                        aria-label="Next week"
                        onClick={() => {
                          setDate(add(date, 7));
                          setSelected(undefined);
                        }}
                      >
                        <ChevronRight />
                      </button>
                    </div>
                    <h2>{date.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
                    <button
                      className="outline today"
                      onClick={() => {
                        setDate(new Date());
                        setSelected(undefined);
                      }}
                    >
                      Today
                    </button>
                  </>
                ) : (
                  <h2>{tab === "Drafts" ? tab : tab + " posts"}</h2>
                )}
                <div className="filter">
                  <SlidersHorizontal />
                  <select
                    aria-label="Filter by account"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">All accounts</option>
                    {channels.map((c) => (
                      <optgroup key={c} label={names[c]}>
                        <option value={c}>All {names[c]}</option>
                        {accounts
                          .filter((a) => a.channel === c)
                          .map((a) => (
                            <option value={a.id} key={a.id}>
                              {a.name} · {a.externalId}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>
              {tab === "Upcoming" && (
                <div className="week">
                  {week.map((d) => {
                    const today = d.toDateString() === new Date().toDateString(),
                      chosen = selected?.toDateString() === d.toDateString();
                    const count = filtered.filter(
                      (p) =>
                        tabFor(p) === "Upcoming" &&
                        p.scheduledAt?.toDateString() === d.toDateString(),
                    ).length;
                    return (
                      <button
                        key={+d}
                        aria-label={
                          d.toLocaleDateString("en-US", { dateStyle: "full" }) +
                          ", " +
                          count +
                          " upcoming"
                        }
                        aria-pressed={chosen}
                        aria-current={today ? "date" : undefined}
                        onClick={() => setSelected(chosen ? undefined : d)}
                      >
                        <small>{d.toLocaleDateString("en-US", { weekday: "short" })}</small>
                        <b>{d.getDate()}</b>
                        {count > 0 && <i />}
                      </button>
                    );
                  })}
                </div>
              )}
              {tab === "Upcoming" && (
                <div className="listTitle">
                  {selected ? dateLabel(selected) : "All upcoming posts"}
                  {selected && (
                    <button className="link" onClick={() => setSelected(undefined)}>
                      Show all
                    </button>
                  )}
                </div>
              )}
              {!rows.length ? (
                <div className="empty">
                  <Artwork />
                  <h2>
                    {tab === "Upcoming"
                      ? selected
                        ? "No posts on " + dateLabel(selected)
                        : "No upcoming posts"
                      : "No " + tab.toLowerCase() + (tab === "Drafts" ? "" : " posts")}
                  </h2>
                  <p>
                    {tab === "Upcoming"
                      ? "Schedule a post to see it here."
                      : tab === "Drafts"
                        ? "Save a draft to finish it later."
                        : tab === "Failed"
                          ? "Posts with delivery problems will appear here."
                          : tab === "Cancelled"
                            ? "Posts you cancel will appear here."
                            : "Posts appear here after the platform confirms delivery."}
                  </p>
                  {(tab === "Upcoming" || tab === "Drafts") && (
                    <button className="outline" onClick={() => compose()}>
                      <Plus />
                      Create post
                    </button>
                  )}
                </div>
              ) : (
                <div className="group posts">
                  {rows.map((p) => (
                    <article key={p.id}>
                      <Icon channel={p.channel} />
                      <div>
                        <b>
                          {account(p.accountId)?.name ?? names[p.channel]} · {p.kind}
                        </b>
                        <small>
                          <span className={"status " + p.status}>{p.status}</span>{" "}
                          {(p.scheduledAt ?? p.updatedAt).toLocaleString()}
                          {p.remoteId && " · ID " + p.remoteId}
                          {p.status === "failed" && " · Post " + p.id}
                        </small>
                        <p>{p.body}</p>
                        {p.mediaUrl && <small>{p.mediaUrl}</small>}
                        {p.retryAt ? (
                          <small>{p.error} Retry {p.retryCount} at {p.retryAt.toLocaleString()}</small>
                        ) : p.error && <p role="alert">{p.error}</p>}
                      </div>
                      {["draft", "scheduled"].includes(p.status) && (
                        <div className="controls">
                          {!p.commentId && (
                            <button aria-label="Edit post" onClick={() => compose(p)}>
                              <SquarePen />
                            </button>
                          )}
                          <button
                            aria-label="Cancel post"
                            disabled={busy}
                            onClick={() =>
                              confirm("Cancel this post?") && mutate("cancel", { id: p.id })
                            }
                          >
                            <Trash2 />
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
          {page === "Accounts" && (
            <>
              {channels.map((c) => (
                <div className="group" key={c}>
                  <article>
                    <Icon channel={c} />
                    <h2>{names[c]}</h2>
                    <button className="outline" onClick={() => addAccount(c)}>
                      <Plus />
                      Connect
                    </button>
                  </article>
                  {accounts
                    .filter((a) => a.channel === c)
                    .map((a) => (
                      <article key={a.id}>
                        <div>
                          <b>{a.name}</b>
                          <small>
                            {a.externalId} ·{" "}
                            {available(a) ? "Connected" : a.connected ? "Expired" : "Disconnected"}
                            {a.expiresAt && " · Expires " + dateLabel(a.expiresAt)}
                          </small>
                        </div>
                        {a.connected && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              confirm(
                                "Disconnect " +
                                  a.name +
                                  "? This cancels queued posts and pauses its rules. In-flight posts may still publish.",
                              ) && mutate("disconnect", { id: a.id })
                            }
                          >
                            <Unplug />
                            Disconnect
                          </button>
                        )}
                      </article>
                    ))}
                </div>
              ))}
            </>
          )}
          {page === "Automations" && (
            <>
              {!rules.length && (
                <div className="empty">
                  <Artwork />
                  <h2>No reply rules yet</h2>
                  <p>Choose a profile, keyword and reply.</p>
                  <button className="outline" onClick={() => automate()}>
                    <Plus />
                    Create rule
                  </button>
                </div>
              )}
              <div className="group posts">
                {rules.map((r) => (
                  <article key={r.id}>
                    <Icon channel="instagram" />
                    <div>
                      <b>
                        {account(r.accountId)?.name} · {r.keyword}
                      </b>
                      <small>
                        <span className={r.enabled ? "status published" : "status"}>
                          {r.enabled ? "Active" : "Paused"}
                        </span>{" "}
                        {r.mediaId || "All posts and Reels"}
                      </small>
                      {r.reply && <p>Public · {r.reply}</p>}
                      {r.dm && <p>Private · {r.dm}</p>}
                    </div>
                    <div className="controls">
                      <button aria-label="Edit rule" onClick={() => automate(r)}>
                        <SquarePen />
                      </button>
                      <button
                        aria-label="Delete rule"
                        disabled={busy}
                        onClick={() =>
                          confirm("Delete this rule?") && mutate("delete", { id: r.id })
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
          {page === "MCP server" && (
            <>
              <article>
                <div>
                  <h2>Streamable HTTP</h2>
                  <code>{url}</code>
                </div>
                <button
                  className="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopied(true);
                    } catch {
                      setError("Select and copy the URL manually.");
                    }
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy URL"}
                </button>
              </article>
              <h2>Authentication</h2>
              <p>
                Use MCP_TOKEN from your server environment as the bearer token. Anyone with this key
                can publish to every connected account and disconnect profiles.
              </p>
              <pre>{"Authorization: Bearer <MCP_TOKEN>"}</pre>
              <h2>Try a draft</h2>
              <p>
                “List my Instagram accounts and save a draft for the first one. Leave it
                unpublished.”
              </p>
            </>
          )}
        </section>
      </main>
      {modal && (
        <dialog
          ref={dialog}
          aria-labelledby="modal-title"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) show(null);
          }}
        >
          <form onSubmit={submit}>
            <div className="heading">
              <h2 id="modal-title">
                {modal === "post"
                  ? editing
                    ? "Edit post"
                    : "New post"
                  : modal === "account"
                    ? "Connect account"
                    : rule
                      ? "Edit rule"
                      : "New reply rule"}
              </h2>
              <button type="button" aria-label="Close" disabled={busy} onClick={() => show(null)}>
                <X />
              </button>
            </div>
            {modal !== "rule" && (
              <div className="platforms">
                {channels.map((c) => (
                  <button
                    type="button"
                    aria-pressed={channel === c}
                    key={c}
                    onClick={() => choose(c)}
                  >
                    <Icon channel={c} />
                    {names[c]}
                  </button>
                ))}
              </div>
            )}
            {modal === "account" && (
              <div key={channel}>
                {channel !== "telegram" && (
                  <>
                    <a className="primary" href={"/api/connect/" + channel}>
                      Continue with {names[channel]}
                      <ArrowRight />
                    </a>
                    <p>Or use an existing access token.</p>
                  </>
                )}
                <label>
                  {channel === "telegram" ? "Bot token" : names[channel] + " token"}
                  <input type="password" name="token" autoComplete="off" required />
                </label>
                {channel === "telegram" && (
                  <label>
                    Chat ID or @channel
                    <input required name="chatId" />
                  </label>
                )}
                <p>Postline checks the profile and encrypts the token before saving it.</p>
              </div>
            )}
            {modal === "rule" && (
              <>
                <RuleTarget
                  profiles={active.filter((a) => a.channel === "instagram")}
                  rule={rule}
                  onTargetChange={() => setEnabled(false)}
                />
                {!active.some((a) => a.channel === "instagram") && (
                  <button type="button" className="link" onClick={() => addAccount("instagram")}>
                    Connect Instagram
                  </button>
                )}
                <label>
                  Keyword
                  <input name="keyword" required placeholder="Link" defaultValue={rule?.keyword} />
                </label>
                <small>Matches any part of a comment. Use * for all comments.</small>

                <label>
                  Public reply
                  <textarea name="reply" defaultValue={rule?.reply ?? ""} />
                </label>
                <label>
                  Private message
                  <textarea name="dm" defaultValue={rule?.dm ?? ""} />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    name="enabled"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  Enable for new comments
                </label>
              </>
            )}
            {modal === "post" && (
              <>
                {connected.length ? (
                  accountSelect(connected, editing?.accountId ?? filter)
                ) : (
                  <p>Connect {names[channel]} in Accounts to publish. You can save a draft now.</p>
                )}
                <label>
                  Post content
                  <textarea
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
                      <button
                        type="button"
                        key={k}
                        aria-pressed={kind === k}
                        onClick={() => setKind(k)}
                      >
                        <Glyph />
                        {channel === "instagram" && k === "video" ? "Reel" : k}
                      </button>
                    );
                  })}
                  <small>
                    {body.length} / {max}
                  </small>
                </div>
                {kind !== "text" && (
                  <label>
                    Public {kind} URL
                    <input
                      name="mediaUrl"
                      type="url"
                      placeholder="https://"
                      defaultValue={editing?.mediaUrl ?? ""}
                    />
                  </label>
                )}
                <div className="modes">
                  <button
                    type="button"
                    aria-pressed={mode === "schedule"}
                    onClick={() => setMode("schedule")}
                  >
                    <Clock3 />
                    Schedule
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === "publish"}
                    onClick={() => setMode("publish")}
                  >
                    <Send />
                    Publish now
                  </button>
                </div>
                <label hidden={mode !== "schedule"}>
                  Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                  <input
                    type="datetime-local"
                    disabled={mode !== "schedule"}
                    name="time"
                    defaultValue={localDate(initialTime)}
                  />
                </label>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <footer>
              {modal === "post" && (
                <button disabled={busy} className="outline" value="draft">
                  Save draft
                </button>
              )}
              <button
                disabled={busy || (modal === "post" && !connected.length)}
                className="primary"
              >
                {busy
                  ? "Saving…"
                  : modal === "account"
                    ? "Connect"
                    : modal === "rule"
                      ? "Save rule"
                      : mode === "publish"
                        ? "Publish now"
                        : "Schedule post"}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </div>
  );
}
