"use client";

import { SocialEngagement } from "../social-engagement";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChartNoAxesColumn, ChevronLeft, ChevronRight, Copy, Plus, SquarePen, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, Slot } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@/components/ui/empty";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LoadingRows } from "../dashboard-loading";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { channels, names, plannerTabs as tabs } from "@/lib/channels";
import type { Post } from "@/lib/schema";
import { Artwork, Icon } from "../art";
import { Batch } from "../batch";
import { AccountOption, RowActions, SearchBox } from "../collections";
import { commentTriggerLabel } from "../comment-trigger";
import { add, dateLabel, unconfirmed, useDashboard } from "../workspace";

const HOUR = 48;
const SLOT = 45; // minutes an event occupies on the grid
const LANES = 3; // overlapping events side by side before the rest fold into "+N"
const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const minutes = (d: Date) => d.getHours() * 60 + d.getMinutes();

export function Planner() {
  const { accounts = [], active, compose, go, planner } = useDashboard();
  const {
    date, setDate, monday, tab, setTab, filter, setFilter, selected, setSelected,
    query, setQuery, newest, setNewest, calendar, setCalendar, picking, setPicking,
    data, loading, shown, canPost, scope, setCursor,
  } = planner;
  const post = useSearchParams().get("post");
  useEffect(() => {
    if (post && /^[a-f0-9-]{36}$/i.test(post)) {
      setTab("Upcoming");
      setQuery(post);
    }
  }, [post, setTab, setQuery]);
  if (!date || !monday) return null;
  const grid = !!scope?.week;
  // Content follows the scope its data came from; while the next tab loads, the last one stays whole.
  const view = shown ?? scope;
  const showGrid = !!view?.week;
  const showTab = view?.tab ?? tab;
  const showMonday = view ? view.boundaries[0] : monday;
  const shift = (n: number) => {
    setDate(add(date, n));
    setSelected(undefined);
  };
  return (
    <Tabs
      value={tab}
      onValueChange={(t) => {
        setTab(t as typeof tab);
        setNewest(t !== "Upcoming");
        setSelected(undefined);
      }}
      className="gap-0"
    >
      <div className="tools">
        <TabsList aria-label="Post status" className="overflow-x-auto">
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t}>
              {t}
              <small className="inline-block min-w-[2ch] text-left tabular-nums">{data === null ? "—" : data?.counts[t] ?? "…"}</small>
            </TabsTrigger>
          ))}
        </TabsList>
        <SearchBox className="sm:max-w-44" query={query} change={(v) => setQuery(v.slice(0, 8192))} placeholder="Search posts" />
        <Select value={filter || "all"} onValueChange={(v) => setFilter(v === "all" ? "" : v)}>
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
                {accounts.filter((a) => a.channel === c).map((a) => <AccountOption key={a.id} account={a} />)}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <Batch accounts={active} onDone={() => {
          go("Planner");
          setTab("Upcoming");
          setNewest(false);
        }} />
        {/* Controls that come and go live on the right, so the left side never moves. */}
        <div className="ml-auto flex items-center gap-1">
            {!grid && (
          <Select value={newest ? "new" : "old"} onValueChange={(v) => setNewest(v === "new")}>
            <SelectTrigger aria-label="Sort posts">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectGroup>
                <SelectItem value="old">Oldest first</SelectItem>
                <SelectItem value="new">Newest first</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
            )}
            {grid && (
              <>
                <Button size="sm" variant="outline" onClick={() => { setDate(new Date()); setSelected(undefined); }}>
                  Today
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Previous week" onClick={() => shift(-7)}>
                  <ChevronLeft />
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Next week" onClick={() => shift(7)}>
                  <ChevronRight />
                </Button>
                <Popover open={picking} onOpenChange={setPicking}>
                  <PopoverTrigger asChild>
                    <Button aria-label="Jump to date" variant="ghost" size="sm" className="font-medium tabular-nums">
                      {date.toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="end">
                    <Calendar
                      mode="single"
                      weekStartsOn={1}
                      defaultMonth={date}
                      onSelect={(d) => {
                        if (d) setDate(d);
                        setPicking(false);
                      }}
                    />
                  </PopoverContent>
                </Popover>
              </>
            )}
            {tab === "Upcoming" && (
              <TabsListToggle
                value={calendar ? "week" : "list"}
                onChange={(v) => {
                  setCalendar(v === "week");
                  setSelected(undefined);
                }}
              />
            )}
        </div>
      </div>
      {/* Stale rows fade only if the next answer is slow, so quick switches don't blink. */}
      <TabsContent value={tab} aria-busy={loading}
        className="transition-opacity duration-150 aria-busy:opacity-60 aria-busy:delay-200">
        {/* Stale rows stay on screen, so announce the reload for screen readers. */}
        {loading && data !== undefined && <span role="status" aria-label="Loading posts" className="sr-only" />}
        {!showGrid && selected && (
          <div className="flex items-center gap-2 border-b px-5 py-2 text-sm">
            {dateLabel(selected)}
            <Button variant="link" size="sm" onClick={() => setSelected(undefined)}>Show all</Button>
          </div>
        )}
        {data === null ? null : showGrid && (!data || data.counts.Upcoming || filter) ? (
          // The grid is the loading state too: its frame shows at once and posts fill in.
          <WeekGrid
            monday={showMonday}
            rows={data?.rows ?? []}
            ready={!!data}
            create={canPost ? (at) => {
              setSelected(at);
              compose();
            } : undefined}
            open={(day) => {
              setCalendar(false);
              setSelected(day);
            }}
          />
        ) : !data ? (
          <div role="status" aria-label="Loading posts">
            <LoadingRows />
          </div>
        ) : !data.rows.length ? (
          query.trim() || filter ? (
            <Empty>
              No matching posts.
              <Button variant="outline" onClick={planner.reset}>Clear filters</Button>
            </Empty>
          ) : (
            <Empty className="min-h-[45vh]">
              <EmptyHeader>
                <Artwork />
                <EmptyTitle>
                  {showTab === "Upcoming"
                    ? selected ? "No posts on " + dateLabel(selected) : "No upcoming posts"
                    : "No " + showTab.toLowerCase() + (showTab === "Drafts" ? "" : " posts")}
                </EmptyTitle>
                <EmptyDescription>
                  {{
                    Upcoming: "Schedule a post to see it here.",
                    Drafts: "Save a draft to finish it later.",
                    Failed: "Posts with delivery problems will appear here.",
                    Cancelled: "Posts you cancel will appear here.",
                    Published: "Posts appear here after the platform confirms delivery.",
                  }[showTab]}
                </EmptyDescription>
              </EmptyHeader>
              {(showTab === "Upcoming" || showTab === "Drafts") && (
                <Button disabled={!canPost} onClick={() => compose()}>
                  <Plus />
                  Create post
                </Button>
              )}
            </Empty>
          )
        ) : (
          <div className="posts">
            {data.rows.map((p) => <PostRow key={p.id} post={p} />)}
          </div>
        )}
        {data && data.total > data.pageSize && (
          <nav aria-label="Post pages" className="flex items-center justify-center gap-3 py-4">
            <Button variant="outline" size="sm" disabled={!data.start}
              onClick={() => setCursor({ scope, offset: data.start - data.pageSize })}>
              Previous
            </Button>
            <small>{data.start + 1}–{data.start + data.rows.length} of {data.total}</small>
            <Button variant="outline" size="sm" disabled={data.start + data.rows.length >= data.total}
              onClick={() => setCursor({ scope, offset: data.start + data.pageSize })}>
              Next
            </Button>
          </nav>
        )}
      </TabsContent>
    </Tabs>
  );
}

function TabsListToggle({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div role="group" aria-label="View" className="flex rounded-md bg-muted p-0.5">
      {["week", "list"].map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          aria-label={v === "week" ? "Calendar view" : "List view"}
          onClick={() => onChange(v)}
          className="h-6 rounded-[3px] px-2.5 text-xs font-medium text-muted-foreground capitalize transition-[background-color,color] duration-150 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
        >
          {v}
        </button>
      ))}
    </div>
  );
}

/** Golden-angle steps keep neighbouring accounts visibly different; a profile keeps its hue across weeks. */
const hue = (index: number) => (265 + Math.max(0, index) * 137.5) % 360; // starts violet, then amber and teal, so no account reads as the red "failed" colour

function layout(items: Post[]) {
  const placed: { p: Post; top: number; lane: number; lanes: number }[] = [];
  const more: { top: number; count: number }[] = [];
  let cluster: typeof placed = [], ends: number[] = [], end = -1;
  const flush = () => {
    const folded = ends.length > LANES ? cluster.filter((c) => c.lane >= LANES - 1) : [];
    if (folded.length) more.push({ top: Math.min(...folded.map((c) => c.top)), count: folded.length });
    cluster.forEach((c) => (c.lanes = Math.min(ends.length, LANES)));
    placed.push(...cluster.filter((c) => !folded.includes(c)));
    cluster = [];
    ends = [];
  };
  for (const p of items) {
    const top = minutes(p.scheduledAt!);
    if (top >= end) flush();
    let lane = ends.findIndex((e) => e <= top);
    if (lane < 0) lane = ends.push(0) - 1;
    ends[lane] = top + SLOT;
    end = Math.max(end, top + SLOT);
    cluster.push({ p, top, lane, lanes: 0 });
  }
  flush();
  return { placed, more };
}

function WeekGrid({ monday, rows, ready, create, open }: {
  monday: Date;
  rows: Post[];
  ready: boolean;
  create?: (at: Date) => void;
  open: (day: Date) => void;
}) {
  const { accounts = [] } = useDashboard();
  const scroller = useRef<HTMLDivElement>(null);
  const days = Array.from({ length: 7 }, (_, i) => add(monday, i));
  const today = new Date();
  const first = Math.min(8 * 60, ...rows.flatMap((p) => (p.scheduledAt ? [minutes(p.scheduledAt)] : [])));
  // Scroll once per week, when its posts arrive; later refreshes must not yank the user's scroll.
  useEffect(() => {
    // Leave room for the hour label, which sits half above its line.
    scroller.current?.scrollTo({ top: Math.max(0, (first / 60 - 1) * HOUR - 12) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monday, ready]);
  const offset = -today.getTimezoneOffset();
  const zone = "GMT" + (offset < 0 ? "−" : "+") + Math.floor(Math.abs(offset) / 60) + (offset % 60 ? ":" + String(Math.abs(offset % 60)).padStart(2, "0") : "");
  return (
    <div ref={scroller} className="posts relative max-h-[calc(100dvh-7.5rem)] overflow-auto">
      <div className="min-w-[720px]">
        <div className="sticky top-0 z-20 grid grid-cols-[3.5rem_repeat(7,1fr)] border-b bg-background">
          <small className="self-end pb-1.5 text-center text-[10px]">{zone}</small>
          {days.map((d) => {
            const now = d.toDateString() === today.toDateString();
            return (
              <div key={+d} className="flex flex-col items-center gap-0.5 py-2" aria-current={now ? "date" : undefined}>
                <small className={"uppercase " + (now ? "font-medium text-primary" : "")}>
                  {d.toLocaleDateString("en-US", { weekday: "short" })}
                </small>
                <span className={"grid size-8 place-items-center rounded-full text-lg tabular-nums " + (now ? "bg-primary text-primary-foreground" : "")}>
                  {d.getDate()}
                </span>
              </div>
            );
          })}
        </div>
        <div className="relative grid grid-cols-[3.5rem_repeat(7,1fr)]" style={{ height: 24 * HOUR }}>
          <div aria-hidden>
            {Array.from({ length: 24 }, (_, h) => (
              <small key={h} className="block h-12 -translate-y-2 pr-2 text-right text-[10px] tabular-nums">
                {h ? `${String(h).padStart(2, "0")}:00` : ""}
              </small>
            ))}
          </div>
          {days.map((d) => {
            const items = rows
              .filter((p) => p.scheduledAt && p.scheduledAt.toDateString() === d.toDateString())
              .sort((a, b) => +a.scheduledAt! - +b.scheduledAt!);
            const now = d.toDateString() === today.toDateString();
            const { placed, more } = layout(items);
            return (
              <div
                key={+d}
                className="relative border-l bg-[repeating-linear-gradient(to_bottom,transparent_0_47px,var(--line)_47px_48px)]"
                onClick={create && ((e) => {
                  if (e.target !== e.currentTarget) return;
                  const at = new Date(d);
                  const slot = Math.floor(e.nativeEvent.offsetY / (HOUR / 2)) * 30;
                  at.setHours(0, slot, 0, 0);
                  if (at > new Date()) create(at);
                })}
              >
                {now && (
                  <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary"
                    style={{ top: (minutes(today) / 60) * HOUR }}>
                    <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-primary" />
                  </div>
                )}
                {more.map(({ top, count }) => (
                  <button
                    key={"more" + top}
                    type="button"
                    className="absolute rounded-md px-1.5 text-left text-xs font-medium text-muted-foreground hover:bg-muted"
                    style={{ top: (top / 60) * HOUR, left: `${((LANES - 1) / LANES) * 100}%`, width: `${100 / LANES}%` }}
                    aria-label={`${count} more posts on ${dateLabel(d)}`}
                    onClick={() => open(d)}
                  >
                    +{count}
                  </button>
                ))}
                {placed.map(({ p, top, lane, lanes }) => (
                  <article
                    key={p.id}
                    className="absolute p-px"
                    style={{
                      top: (top / 60) * HOUR,
                      height: (SLOT / 60) * HOUR,
                      left: `${(lane / lanes) * 100}%`,
                      width: `${100 / lanes}%`,
                    }}
                  >
                    <PostOpen post={p} hover>
                      <button
                        type="button"
                        className="event"
                        style={{ "--hue": hue(accounts.findIndex((a) => a.id === p.accountId)) } as React.CSSProperties}
                        data-state={p.status}
                        data-past={p.status === "published" || p.status === "failed" || undefined}
                      >
                        <b className="truncate">{time(p.scheduledAt!)} · <AccountName post={p} /></b>
                        <span className="line-clamp-1">{p.body}</span>
                      </button>
                    </PostOpen>
                  </article>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function AccountName({ post }: { post: Post }) {
  const { accounts = [] } = useDashboard();
  return <>{accounts.find((a) => a.id === post.accountId)?.name ?? names[post.channel]}</>;
}

/** Short labels describing a post, shown as chips on rows and in the quick view. */
function details(p: Post) {
  return [
    p.kind === "carousel" && `${p.r2Media?.length ?? p.mediaUrls?.length ?? 0} slides`,
    (p.coverUrl || p.r2Media?.some((file) => file.role === "cover")) && "Custom cover",
    p.isAiGenerated && "AI label",
    p.isTrialReel && "Trial Reel · manual sharing",
    p.automation?.flowVersionId
      ? `Flow ${p.status === "cancelled" ? "cancelled" : p.automation.state}`
      : p.automation && p.status === "scheduled" &&
        `Reply rule · ${commentTriggerLabel(p.automation.keyword ?? "", p.automation.trigger) || "Any comment"}`,
    p.status === "published" && p.remoteId && !!p.r2Media?.length &&
      (p.r2CleanupCompletedAt ? "Private media deleted from R2"
        : p.r2CleanupError ? "R2 cleanup retrying"
        : p.r2CleanupAt ? "R2 cleanup pending"
        : "R2 cleanup status unavailable"),
  ].filter((x): x is string => !!x);
}

function Status({ post: p }: { post: Post }) {
  return (
    <span className="status" data-state={p.status}>
      {unconfirmed(p) ? "Unconfirmed" : p.status === "held" ? "Held" : p.status}
    </span>
  );
}

/** What a post says and where it stands; shown on hover and in the details dialog. */
function PostPreview({ post: p }: { post: Post }) {
  const when = p.scheduledAt ?? p.updatedAt;
  return (
    <>
      <header className="flex items-start gap-3 pr-6">
        <Icon channel={p.channel} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium"><AccountName post={p} /> · {p.kind}</h3>
          <small className="flex flex-wrap items-center gap-x-2">
            <Status post={p} />
            {when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </small>
        </div>
      </header>
      {p.providerOptions?.title && <strong className="-mb-1.5">{p.providerOptions.title}</strong>}
      <p className="max-h-56 overflow-auto text-[13px] leading-relaxed whitespace-pre-wrap wrap-anywhere">{p.body}</p>
      {!!details(p).length && (
        <div className="flex flex-wrap gap-1">
          {details(p).map((d) => <span key={d} className="chip">{d}</span>)}
        </div>
      )}
      {(p.error || p.remoteId) && (
        <small className="grid gap-0.5 wrap-anywhere">
          {p.retryAt ? <span>{p.error} Retry {p.retryCount} at {p.retryAt.toLocaleString()}</span>
            : p.error && <span className="text-destructive">{p.error}</span>}
          {p.r2CleanupError && <span>{p.r2CleanupError}</span>}
          {p.remoteId && <span className="font-mono">ID {p.remoteId}</span>}
        </small>
      )}
      {p.status === "published" && p.permalink?.startsWith("https://") && (
        <a href={p.permalink} rel="noopener noreferrer" target="_blank" className="w-fit text-xs">Open published post ↗</a>
      )}
    </>
  );
}

/**
 * Hover previews a post with its actions. Click edits a post that can still change;
 * for the rest it pins the same preview, since there is nothing to edit.
 */
function PostOpen({ post: p, hover = false, children }: { post: Post; hover?: boolean; children: React.ReactNode }) {
  const { busy, canPost, compose, duplicate, setRemoval } = useDashboardPost();
  const [peek, setPeek] = useState(false);
  const [engage, setEngage] = useState(false);
  // A click on an editable post commits to the editor; don't let the pending hover delay pop the preview over it.
  const clicked = useRef(false);
  const editable = canPost && !p.commentId && ["draft", "scheduled", "held"].includes(p.status);
  const cancellable = ["draft", "scheduled", "held"].includes(p.status);
  const copyable = !p.commentId && ["failed", "published", "cancelled"].includes(p.status);
  const act = (run: () => void) => () => {
    setPeek(false);
    run();
  };
  return (
    <>
    <HoverCard.Root open={peek} onOpenChange={(v) => setPeek(v && hover && !clicked.current)} openDelay={350} closeDelay={120}>
      <HoverCard.Trigger asChild
        // Preview on keyboard focus only; a mouse click, or focus coming back from a dialog, shouldn't pop it.
        onFocus={(e) => { if (!e.currentTarget.matches(":focus-visible")) e.preventDefault(); }}>
        <Slot.Root onPointerLeave={() => (clicked.current = false)} onClick={() => {
          if (!editable) return setPeek(true);
          clicked.current = true;
          setPeek(false);
          compose(p);
        }}>
          {children}
        </Slot.Root>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content side={hover ? "right" : "bottom"} align="start" sideOffset={6} collisionPadding={12}
          onEscapeKeyDown={() => setPeek(false)} onPointerDownOutside={() => setPeek(false)}
          className="z-50 flex w-96 origin-(--radix-hover-card-content-transform-origin) flex-col gap-3 rounded-lg bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-150 ease-(--ease-out) data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
          <PostPreview post={p} />
          {(editable || cancellable || copyable) && (
            <footer className="-mx-4 -mb-4 flex justify-end gap-1.5 border-t bg-muted/40 px-3 py-2">
              {cancellable && (
                <Button variant="ghost" size="sm" className="mr-auto text-destructive"
                  onClick={act(() => setRemoval({ action: "cancel", id: p.id, revision: p.revision, name: p.body }))}>
                  <Trash2 /> Cancel post
                </Button>
              )}
              {engagement(p) && (
                <Button variant="ghost" size="sm" className="mr-auto" onClick={act(() => setEngage(true))}>
                  <ChartNoAxesColumn /> Engagement
                </Button>
              )}
              {copyable && (
                <Button variant="outline" size="sm" disabled={busy || !canPost} onClick={act(() => duplicate(p))}>
                  <Copy /> {p.r2Media?.length ? "Copy without private media" : "Copy to draft"}
                </Button>
              )}
              {editable && (
                <Button size="sm" onClick={act(() => compose(p))}>
                  <SquarePen /> {p.status === "held" ? "Reschedule" : "Edit"}
                </Button>
              )}
            </footer>
          )}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
    {/* Lives outside the card: the card unmounts when the pointer leaves for the dialog. */}
    <EngagementDialog post={p} open={engage} onOpenChange={setEngage} />
    </>
  );
}

/** Channels whose published posts report likes, comments and replies. */
function engagement(p: Post) {
  return p.status === "published" && p.accountId && ["youtube", "reddit", "bluesky", "x"].includes(p.channel)
    ? (p.channel as "youtube" | "reddit" | "bluesky" | "x") : undefined;
}

function EngagementDialog({ post: p, open, onOpenChange }: { post: Post; open: boolean; onOpenChange: (v: boolean) => void }) {
  const channel = engagement(p);
  if (!channel) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-lg">
        <DialogTitle>Engagement · <AccountName post={p} /></DialogTitle>
        <DialogDescription className="line-clamp-2">{p.providerOptions?.title ?? p.body}</DialogDescription>
        {open && <SocialEngagement channel={channel} accountId={p.accountId!} postId={p.id} autoLoad />}
      </DialogContent>
    </Dialog>
  );
}

function useDashboardPost() {
  const { busy, compose, duplicate, setRemoval, planner } = useDashboard();
  return { busy, compose, duplicate, setRemoval, canPost: planner.canPost };
}

function PostRow({ post: p }: { post: Post }) {
  const { busy, canPost, compose, duplicate, setRemoval } = useDashboardPost();
  const [engage, setEngage] = useState(false);
  const when = p.scheduledAt ?? p.updatedAt;
  const chips = details(p);
  return (
    <article className="group flex items-center gap-1 border-b pr-2 pl-4 hover:bg-muted/40 max-md:py-2 sm:pl-5 md:h-11">
      <PostOpen post={p}>
        {/* Below md, chips and errors drop to a second line instead of disappearing. */}
        <button type="button" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-left md:h-full md:flex-nowrap">
          <Icon channel={p.channel} />
          <span className="w-32 shrink-0 truncate font-medium max-sm:w-24"><AccountName post={p} /></span>
          <small className="w-14 shrink-0 capitalize max-sm:hidden">{p.kind}</small>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {p.providerOptions?.title && <b className="font-medium text-foreground">{p.providerOptions.title} · </b>}
            {p.body}
          </span>
          {(chips.length > 0 || p.error) && (
            <span className="flex min-w-0 shrink items-center gap-1 overflow-hidden max-md:order-last max-md:basis-full max-md:pl-7">
              {chips.map((d) => <span key={d} className="chip">{d}</span>)}
              {p.error && <span role="alert" className="max-w-48 shrink-0 truncate text-xs">{p.error}</span>}
            </span>
          )}
          <small className="flex w-40 shrink-0 items-center justify-end gap-2 tabular-nums max-sm:w-auto">
            <Status post={p} />
            {when.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, {time(when)}
          </small>
        </button>
      </PostOpen>
      {engagement(p) && (
        <>
          <Button variant="ghost" size="icon-sm" aria-label="View engagement" title="View engagement" onClick={() => setEngage(true)}>
            <ChartNoAxesColumn />
          </Button>
          <EngagementDialog post={p} open={engage} onOpenChange={setEngage} />
        </>
      )}
      {!p.commentId && ["failed", "published", "cancelled"].includes(p.status) && (
        <Button variant="ghost" size="icon-sm" disabled={busy || !canPost} onClick={() => duplicate(p)}
          aria-label={p.r2Media?.length ? "Copy without private media" : "Copy to draft"}>
          <Copy />
        </Button>
      )}
      {["draft", "scheduled", "held"].includes(p.status) && (
        <RowActions
          kind="post"
          edit={!canPost || p.commentId ? undefined : () => compose(p)}
          editLabel={p.status === "held" ? "Reschedule" : undefined}
          remove={() => setRemoval({ action: "cancel", id: p.id, revision: p.revision, name: p.body })}
        />
      )}
    </article>
  );
}
