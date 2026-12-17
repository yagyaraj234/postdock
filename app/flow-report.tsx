"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VariationReport } from "./flow-variation";
import { conversationStats } from "./analytics-actions";

export function FlowReport({ accountId }: { accountId: string }) {
  const [mediaId, setMedia] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof conversationStats>>>();
  const invalid = mediaId && !/^\d{1,50}$/.test(mediaId) ? "Enter a numeric media ID."
    : through && from > through ? "Choose an end date on or after the start date." : "";
  async function load() {
    setBusy(true);
    setFailed(false);
    setRows(undefined);
    try {
      setRows(await conversationStats(accountId, {
        mediaId: mediaId || undefined, from: from || undefined, through: through || undefined,
      }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid min-w-0 gap-3" aria-label="Conversation outcomes" aria-busy={busy}>
      <h2 className="font-semibold">Conversation outcomes</h2>
      <form className="flex flex-wrap items-end gap-3 text-sm" onChange={() => setRows(undefined)}
        onSubmit={event => { event.preventDefault(); if (!invalid && !busy) void load(); }}>
        <label>Conversation media ID
          <Input placeholder="All media" inputMode="numeric" disabled={busy} value={mediaId}
            onChange={e => setMedia(e.target.value.trim())} />
        </label>
        <label>From date (UTC)
          <Input type="date" disabled={busy} value={from} onChange={e => setFrom(e.target.value)} />
        </label>
        <label>Through date (UTC)
          <Input type="date" disabled={busy} value={through} onChange={e => setThrough(e.target.value)} />
        </label>
        <Button type="submit" disabled={busy || !!invalid}>{busy ? "Loading…" : "Load report"}</Button>
      </form>
      {invalid && <p role="alert">{invalid}</p>}
      {failed && <p role="alert">Could not load conversation outcomes. Refresh and try again.</p>}
      {rows?.length === 0 && <p role="status">No matches in this period.</p>}
      {!!rows?.length && <p className="text-sm text-muted-foreground">
        Dates select matches by profile, media and published version. Later outcomes stay with that match.
        Eligible people count each participant who started once. Each tracked link counts once per message. Automated visits can inflate estimates.
        Receipts and redirects cannot prove reading or explain follower growth.
      </p>}
      {rows?.map(row => (
        <article className="grid gap-2 border-t py-3 text-sm wrap-anywhere" key={row.versionId + "/" + row.mediaId}>
          <h3 className="font-medium">{row.name} · Revision {row.revision} · {row.versionId.slice(0, 8)}</h3>
          <p>Media {row.mediaId ?? "unavailable"} · {row.firstStart.toISOString().slice(0, 10)} – {row.lastStart.toISOString().slice(0, 10)} UTC</p>
          <dl className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-3 xl:grid-cols-6">
            {Object.entries({
              Matches: row.matches, "Eligible people": row.eligiblePeople, "Accepted openers": row.acceptedOpeners,
              Responses: row.responses, Responders: row.responders, "Links sent": row.linksSent,
              "Follow checks": row.checks, Unknown: row.unknownChecks, Unavailable: row.unavailableChecks,
              "Confirmed no to yes": row.confirmedChanges, "Estimated clicks": row.estimatedClicks,
              "Estimated clickers": row.estimatedClickers, Skips: row.skips, Failed: row.failures,
              Uncertain: row.uncertain, Cancelled: row.cancelled,
            }).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-lg font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          {row.eligiblePeople > 0 && <div>
            <p>{row.estimatedClicks} / {row.eligiblePeople} estimated clicks per eligible person</p>
            <p>{row.estimatedClickers} / {row.eligiblePeople} estimated clickers · {row.responders} / {row.eligiblePeople} responders</p>
          </div>}
          <VariationReport row={row} />
          <p>{row.remindersSent} {row.remindersSent === 1 ? "reminder" : "reminders"} sent</p>
          {Object.entries(row.issues).map(([reason, total]) => <p key={reason}>{reason} · {total}</p>)}
        </article>
      ))}
    </section>
  );
}
