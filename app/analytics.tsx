"use client";

import { commentTriggerLabel } from "./comment-trigger";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyDescription, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Account } from "../lib/schema";
import { media } from "./actions";
import { insights, replyStats } from "./analytics-actions";
import { FlowReport } from "./flow-report";
import { accountStatus } from "./collections";

export function Analytics({ accounts, connect }: { accounts: Account[]; connect: () => void }) {
  const profiles = accounts.filter((a) => a.channel === "instagram");
  const [selected, setSelected] = useState("");
  const account = profiles.find((a) => a.id === selected) ?? profiles[0];
  if (!account)
    return (
      <Empty className="min-h-[62vh]">
        <EmptyHeader>
          <EmptyTitle>Instagram analytics</EmptyTitle>
          <EmptyDescription>Connect a profile to see post performance and reply activity.</EmptyDescription>
        </EmptyHeader>
        <Button onClick={connect}>Connect Instagram</Button>
      </Empty>
    );
  return (
    <>
      <div className="tools">
        <Select value={account.id} onValueChange={setSelected}>
          <SelectTrigger aria-label="Instagram account"><SelectValue /></SelectTrigger>
          <SelectContent>
            {profiles.map((a) => (
              <SelectItem key={a.id} value={a.id}>{a.name} · {a.externalId}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid min-w-0 gap-8 p-4 sm:p-6" key={account.id}>
        {accountStatus(account) === "Connected"
          ? <InstagramMetrics id={account.id} />
          : <Button className="justify-self-start" onClick={connect}>Reconnect Instagram</Button>}
        <FlowReport accountId={account.id} />
        <ReplyPerformance id={account.id} />
      </div>
    </>
  );
}

function InstagramMetrics({ id }: { id: string }) {
  const [mediaId, setMediaId] = useState("");
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof media>>["items"]>();
  const [report, setReport] = useState<Awaited<ReturnType<typeof insights>>>();
  const [pending, setPending] = useState<"recent" | "insights">();
  const busy = !!pending;
  const [error, setError] = useState("");
  function select(value: string) {
    setMediaId(value);
    setReport(undefined);
    setError("");
  }
  async function load(browse: boolean) {
    setPending(browse ? "recent" : "insights");
    setError("");
    try {
      if (browse) {
        const result = await media(id);
        setRecent(result.items);
        if (result.error) setError(result.error);
      } else {
        setReport(await insights(id, mediaId));
      }
    } catch {
      setError("Could not load Instagram data. Check your connection and try again.");
    } finally {
      setPending(undefined);
    }
  }
  return (
    <section className="grid min-w-0 gap-3" aria-busy={busy}>
      <h2 className="font-semibold">Instagram insights</h2>
      <div className="flex flex-wrap gap-2">
        <Input
          className="max-w-56"
          aria-label="Post or Reel media ID"
          inputMode="numeric"
          placeholder="Post or Reel media ID"
          value={mediaId}
          onChange={(e) => select(e.target.value.trim())}
          disabled={busy}
        />
        {recent?.length ? (
          <Select value={recent.some((m) => m.id === mediaId) ? mediaId : ""} onValueChange={select} disabled={busy}>
            <SelectTrigger className="max-w-full sm:max-w-72" aria-label="Recent media">
              <SelectValue placeholder="Select a post or Reel" />
            </SelectTrigger>
            <SelectContent>
              {recent.map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.caption?.slice(0, 36)} · {m.id}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => load(true)} aria-label="Browse recent posts">
            {pending === "recent" && <Spinner aria-label="Loading recent posts" />}
            Browse recent posts
          </Button>
        )}
        <Button disabled={busy || !/^\d{1,50}$/.test(mediaId)} onClick={() => load(false)} aria-label="Load insights">
          {pending === "insights" && <Spinner aria-label="Loading insights" />}
          Load insights
        </Button>
      </div>
      {mediaId && !/^\d{1,50}$/.test(mediaId) && <p role="alert">Enter a numeric media ID.</p>}
      {recent?.length === 0 && <p>No recent posts or Reels found.</p>}
      {pending === "insights" && !report && (
        <div className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14" />)}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <dl className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-3 xl:grid-cols-6">
            {Object.entries(report.metrics).map(([name, value]) => name !== "failed" && (
              <div key={name}>
                <dt className="text-sm text-muted-foreground">{name}</dt>
                <dd className="text-2xl font-medium tabular-nums">{value?.toLocaleString() ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {report.growth && (
            <p>Follower change since {report.growth.since.toLocaleDateString()} ·{" "}
              {report.growth.change.toLocaleString(undefined, { signDisplay: "exceptZero" })}
            </p>
          )}
          {report.metrics.failed && <p role="alert">Check the media ID and reconnect with Instagram insights access.</p>}
          <p className="text-sm text-muted-foreground">
            Lifetime post metrics and current profile followers. A dash means data is unavailable.
          </p>
        </>
      )}
    </section>
  );
}

function ReplyPerformance({ id }: { id: string }) {
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [status, setStatus] = useState<"loading" | "failed" | "ready">("loading");
  const loading = status === "loading";
  const [data, setData] = useState<Awaited<ReturnType<typeof replyStats>>>();
  useEffect(() => {
    let current = true;
    setStatus("loading");
    replyStats(id, page)
      .then((result) => {
        if (!current) return;
        setData(result);
        setStatus("ready");
      })
      .catch(() => { if (current) setStatus("failed"); });
    return () => { current = false; };
  }, [id, page, refresh]);
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Comment automation</h2>
        <Button variant="outline" aria-label="Refresh" disabled={loading} onClick={() => setRefresh(refresh + 1)}>
          {loading && <Spinner aria-label="Loading reply activity" />}
          Refresh
        </Button>
      </div>
      {status === "failed" && (
        <p role="alert">Could not load replies. {data && "Showing the previous results. "}Refresh to try again.</p>
      )}
      {loading && !data && (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}
        </div>
      )}
      {data && (!data.rows.length ? (
        <p>{page ? "No more results." : "Matched comments will appear here after your first rule triggers."}</p>
      ) : (
        <>
          <Table aria-label="Instagram automation activity">
            <TableHeader>
              <TableRow>
                {["Media ID", "Rule", "Matched", "Replies sent", "DMs sent", "Replies failed", "DMs failed"].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((row) => (
                <TableRow key={row.mediaId + "/" + row.ruleId}>
                  <TableCell>{row.mediaId ?? "Unattributed"}</TableCell>
                  <TableCell className="max-w-48 whitespace-normal wrap-anywhere">
                    {row.keyword !== null ? commentTriggerLabel(row.keyword, row.trigger) : row.ruleId ? "Deleted or moved" : "Unattributed"}
                    {row.ruleId && <small className="block text-muted-foreground">{row.ruleId.slice(0, 8)}</small>}
                  </TableCell>
                  <TableCell>{row.matched}</TableCell>
                  <TableCell>{row.replies}</TableCell>
                  <TableCell>{row.dms}</TableCell>
                  <TableCell>{row.failedReplies}</TableCell>
                  <TableCell>{row.failedDms}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-sm text-muted-foreground">
            Each matched comment counts once, even if it triggers both replies. Rule names show current keywords.
          </p>
        </>
      ))}
      {(page > 0 || data?.more) && (
        <div className="flex gap-2">
          <Button variant="outline" disabled={loading || !page} onClick={() => { setData(undefined); setPage(page - 1); }}>Previous</Button>
          <Button variant="outline" disabled={loading || !data?.more} onClick={() => { setData(undefined); setPage(page + 1); }}>Next</Button>
        </div>
      )}
    </section>
  );
}
