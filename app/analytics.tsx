"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Account } from "../lib/schema";
import { media } from "./actions";
import { insights, replyStats } from "./analytics-actions";
import { accountStatus } from "./collections";

export function Analytics({ accounts }: { accounts: Account[] }) {
  const profiles = accounts.filter((a) => a.channel === "instagram");
  const [selected, setSelected] = useState("");
  const account = profiles.find((a) => a.id === selected) ?? profiles[0];
  if (!account)
    return <p className="p-5">Connect Instagram in Accounts to see post and reply performance.</p>;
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
          : <p>Reconnect this profile in Accounts to load Instagram insights.</p>}
        <ReplyPerformance id={account.id} />
      </div>
    </>
  );
}

function InstagramMetrics({ id }: { id: string }) {
  const [mediaId, setMediaId] = useState("");
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof media>>["items"]>();
  const [report, setReport] = useState<Awaited<ReturnType<typeof insights>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function select(value: string) {
    setMediaId(value);
    setReport(undefined);
    setError("");
  }
  async function load(browse: boolean) {
    setBusy(true);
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
      setBusy(false);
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
          <Button variant="outline" disabled={busy} onClick={() => load(true)}>Browse recent posts</Button>
        )}
        <Button disabled={busy || !/^\d{1,50}$/.test(mediaId)} onClick={() => load(false)}>
          Load insights
        </Button>
      </div>
      {mediaId && !/^\d{1,50}$/.test(mediaId) && <p role="alert">Enter a numeric media ID.</p>}
      {recent?.length === 0 && <p>No recent posts or Reels found.</p>}
      {busy && <p role="status">Loading Instagram data…</p>}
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
  const [data, setData] = useState<Awaited<ReturnType<typeof replyStats>> | null>();
  useEffect(() => {
    let current = true;
    setData(undefined);
    replyStats(id, page)
      .then((result) => { if (current) setData(result); })
      .catch(() => { if (current) setData(null); });
    return () => { current = false; };
  }, [id, page, refresh]);
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Comment automation</h2>
        <Button variant="outline" disabled={data === undefined} onClick={() => setRefresh(refresh + 1)}>
          Refresh
        </Button>
      </div>
      {data === undefined ? <p role="status">Loading reply activity…</p> : data === null ? (
        <p role="alert">Could not load replies. Refresh to try again.</p>
      ) : !data.rows.length ? (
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
                    {row.keyword ?? (row.ruleId ? "Deleted or moved" : "Unattributed")}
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
      )}
      {(page > 0 || data?.more) && (
        <div className="flex gap-2">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" disabled={!data?.more} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
    </section>
  );
}
