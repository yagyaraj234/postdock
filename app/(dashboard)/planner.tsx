"use client";

import { SocialEngagement } from "../social-engagement";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Globe2, List, Plus } from "lucide-react";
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
import { Artwork, Icon } from "../art";
import { Batch } from "../batch";
import { AccountOption, RowActions, SearchBox } from "../collections";
import { add, dateLabel, unconfirmed, useDashboard } from "../workspace";

export function Planner() {
  const { accounts = [], active, busy, compose, duplicate, go, setRemoval, planner } = useDashboard();
  const {
    date, setDate, monday, tab, setTab, filter, setFilter, selected, setSelected,
    query, setQuery, newest, setNewest, calendar, setCalendar, picking, setPicking,
    data, canPost, scope, setCursor,
  } = planner;
  const post = useSearchParams().get("post");
  useEffect(() => {
    if (post && /^[a-f0-9-]{36}$/i.test(post)) {
      setTab("Upcoming");
      setQuery(post);
    }
  }, [post, setTab, setQuery]);
  if (!date || !monday) return null;
  const week = Array.from({ length: 7 }, (_, i) => add(monday, i));
  const showWeek = tab === "Upcoming" && calendar;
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
      <div className="overflow-x-auto border-b px-2 py-1 sm:px-4">
        <TabsList variant="line" aria-label="Post status">
          {tabs.map((t) => (
            <TabsTrigger key={t} value={t}>
              {t}
              <small>{data === null ? "—" : data?.counts[t] ?? "…"}</small>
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
                      (data === null ? "Unknown" : count ?? "Loading") +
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
        {data === null ? null : !data ? (
          <div role="status" aria-label="Loading posts">
            <LoadingRows />
          </div>
        ) : !data.rows.length ? (
          query.trim() || filter ? (
            <Empty>
              No matching posts.
              <Button variant="outline" onClick={planner.reset}>
                Clear filters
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
                    {accounts.find((a) => a.id === p.accountId)?.name ?? names[p.channel]} · {p.kind}
                  </b>
                  <small>
                    <span className="status" data-state={p.status}>
                      {unconfirmed(p) ? "Unconfirmed" : p.status === "held" ? "Held" : p.status}
                    </span>{" "}
                    {(p.scheduledAt ?? p.updatedAt).toLocaleString()}
                    {p.remoteId && " · ID " + p.remoteId}
                    {p.status === "failed" && " · Post " + p.id}
                  </small>
                  {p.providerOptions?.title && <strong>{p.providerOptions.title}</strong>}
                  <p>{p.body}</p>
                  {p.status === "published" && p.accountId && (p.channel === "youtube" || p.channel === "reddit" || p.channel === "bluesky" || p.channel === "x") && <SocialEngagement channel={p.channel} accountId={p.accountId} postId={p.id} />}
                  {p.status === "published" && p.permalink?.startsWith("https://") && <a href={p.permalink} rel="noopener noreferrer" target="_blank">Open published post</a>}
                  {p.mediaUrl && <small>{p.mediaUrl}</small>}
                  {(p.coverUrl || p.r2Media?.some((file) => file.role === "cover")) && <small>Custom Reel cover</small>}
                  {p.kind === "carousel" && <small>{p.r2Media?.length ?? p.mediaUrls?.length ?? 0} slides</small>}
                  {p.status === "published" && p.remoteId && !!p.r2Media?.length && (
                    <small>
                      {p.r2CleanupCompletedAt ? "Private media deleted from R2"
                        : p.r2CleanupError ? "R2 cleanup retrying. " + p.r2CleanupError
                        : p.r2CleanupAt ? "R2 cleanup pending"
                        : "R2 cleanup status unavailable"}
                    </small>
                  )}
                  {p.isAiGenerated && <small>AI-generated label requested</small>}
                  {p.isTrialReel && <small>Trial Reel · manual sharing</small>}
                  {p.automation?.flowVersionId ? (
                    <small>Flow {p.status === "cancelled" ? "cancelled" : p.automation.state} · {p.automation.flowVersionId.slice(0, 8)}</small>
                  ) : p.automation && p.status === "scheduled" && (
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
                      {p.r2Media?.length ? "Copy without private media" : "Copy to draft"}
                    </Button>
                  )}
                </div>
                {["draft", "scheduled", "held"].includes(p.status) && (
                  <RowActions
                    kind="post"
                    edit={!canPost || p.commentId ? undefined : () => compose(p)}
                    editLabel={p.status === "held" ? "Reschedule" : undefined}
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
  );
}
