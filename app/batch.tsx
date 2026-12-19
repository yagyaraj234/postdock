import { useRef, useState } from "react";
import { CalendarPlus, Copy, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { batchLimit, newRow, prepareBatch, type BatchRow } from "../lib/batch";
import { socialFormats } from "../lib/social/capabilities";
import { postLimit, names } from "../lib/channels";
import type { Account } from "../lib/schema";
import { AttachmentPicker } from "./attachment-picker";
import { scheduleBatch } from "./batch-actions";
import { uploadMedia } from "./media-library";

function destination(account: Account) {
  return [names[account.channel], account.name, account.externalId].join(" · ");
}

export function Batch({ accounts, onDone }: { accounts: Account[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [review, setReview] = useState<ReturnType<typeof prepareBatch>>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  function edit(row: BatchRow, changes: Partial<BatchRow>) {
    setError("");
    setRows(rows.map((r) => (r === row ? { ...r, ...changes, error: undefined } : r)));
  }

  async function upload(files: File[]) {
    if (!files.length || busy) return;
    const first = rows[0];
    const replace =
      rows.length === 1 &&
      !first.mediaUrl &&
      !first.coverUrl &&
      !first.body &&
      !first.flowVersionId &&
      !accounts.some((a) => a.id === first.accountId && a.channel === "linkedin");
    const next = replace ? [] : [...rows];
    if (next.length + files.length > batchLimit)
      return setError(`Choose up to ${batchLimit - next.length} files.`);
    setError("");
    for (const [index, file] of files.entries()) {
      setBusy(`Uploading ${index + 1} of ${files.length}…`);
      const row = newRow(replace ? first : undefined);
      row.kind = file.type.startsWith("video/") ? "video" : "image";
      try {
        row.mediaUrl = await uploadMedia(file);
        row.filename = file.name;
      } catch (e) {
        row.error = file.name + " · " + (e instanceof Error ? e.message : "Upload failed.");
      }
      next.push(row);
    }
    setRows(next);
    setBusy("");
  }

  async function submit() {
    if (busy) return;
    setError("");
    if (!review) {
      try {
        setReview(prepareBatch(rows, accounts));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Check the posts and try again.");
      }
      return;
    }
    setBusy("Scheduling…");
    try {
      const result = await scheduleBatch(review);
      setReview(undefined);
      if (typeof result === "string") return setError(result);
      const failed = rows.flatMap((row, i) => (result[i] ? [{ ...row, error: result[i] }] : []));
      if (failed.length) {
        setRows(failed);
        setError(
          `${rows.length - failed.length} scheduled. Check the remaining ${failed.length} before retrying.`,
        );
        return;
      }
      toast.success(rows.length === 1 ? "Post scheduled" : `${rows.length} posts scheduled`);
      setRows([]);
      setOpen(false);
      onDone();
    } catch {
      setError("Could not confirm the batch. Retry unchanged to check the same requests.");
    } finally {
      setBusy("");
    }
  }

  const full = rows.length >= batchLimit;
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        if (value && !rows.length) setRows([newRow()]);
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!accounts.length} aria-label="Bulk schedule" title="Bulk schedule">
          <CalendarPlus />
          <span className="max-2xl:hidden">Bulk schedule</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl"
        showCloseButton={!busy}
        onInteractOutside={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") e.stopPropagation();
        }}
      >
        <DialogHeader className="pr-5">
          <DialogTitle>{review ? "Review posts" : "Bulk schedule"}</DialogTitle>
          <DialogDescription>
            One delivery per row · {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4 overflow-y-auto p-1" key={review ? "review" : "edit"}>
          {review
            ? review.map((item, i) => {
                const account = accounts.find((a) => a.id === item.accountId);
                return (
                  <div key={item.requestId} className="min-w-0 space-y-1 border-b pb-3 wrap-anywhere">
                    <b>
                      {i + 1}. {account ? destination(account) : "Account unavailable"}
                    </b>
                    <div>
                      {new Date(item.scheduledAt).toLocaleString()} · {item.kind}
                    </div>
                    {item.providerOptions?.title && <strong>{item.providerOptions.title}</strong>}
                    {item.providerOptions?.subreddit && <p>Community · r/{item.providerOptions.subreddit}</p>}
                    {item.providerOptions?.privacyStatus && <p>Visibility · {item.providerOptions.privacyStatus}</p>}
                    {item.providerOptions?.madeForKids !== undefined && <p>Made for kids · {item.providerOptions.madeForKids ? "Yes" : "No"}</p>}
                    <p className="whitespace-pre-wrap">{item.body}</p>
                    {item.mediaUrl && (
                      <small>
                        {rows[i].filename && rows[i].filename + " · "}
                        {item.mediaUrl}
                      </small>
                    )}
                    {item.automation && <small className="block">
                      Enable flow {item.automation.flowVersionId.slice(0, 8)} after publication
                    </small>}
                    {item.coverUrl && <small className="block">Reel cover · {item.coverUrl}</small>}
                  </div>
                );
              })
            : rows.map((row, i) => {
                const account = accounts.find((a) => a.id === row.accountId);
                const formats = account && socialFormats(account.channel);
                const options = row.providerOptions ?? {};
                const updateOptions = (changes: typeof options) => edit(row, {providerOptions: {...options, ...changes}});
                return (
                  <fieldset
                    key={row.requestId}
                    disabled={!!busy}
                    className="grid min-w-0 gap-2 rounded-lg border p-3"
                  >
                    <legend className="px-1 font-medium">Post {i + 1}</legend>
                    <div className="grid min-w-0 gap-2 sm:grid-cols-[1fr_auto]">
                      <Select
                        value={account?.id ?? ""}
                        onValueChange={(accountId) => {
                          const channel = accounts.find((a) => a.id === accountId)?.channel;
                          const supported = channel && socialFormats(channel);
                          const first = supported?.find(k => k !== "carousel");
                          const kind = first && !supported?.includes(row.kind) ? first :
                            channel === "linkedin"
                              ? "text"
                              : channel === "instagram" && row.kind === "text"
                                ? "image"
                                : row.kind;
                          edit(row, { accountId, kind, flowVersionId: undefined, providerOptions: channel === account?.channel ? options : channel === "youtube" ? {privacyStatus:"private",madeForKids:false} : undefined });
                        }}
                      >
                        <SelectTrigger aria-label="Account" className="w-full min-w-0">
                          <SelectValue placeholder="Choose account" />
                        </SelectTrigger>
                        <SelectContent position="popper">
                          {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {destination(a)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        aria-label="Local time"
                        type="datetime-local"
                        value={row.time}
                        onChange={(e) => edit(row, { time: e.target.value })}
                      />
                    </div>
                    {(account?.channel === "reddit" || account?.channel === "youtube") &&
                      <label>Title<Input value={options.title ?? ""} onChange={e => updateOptions({title:e.target.value})} /></label>}
                    {account?.channel === "reddit" && <>
                      <label>Subreddit<Input value={options.subreddit ?? ""} onChange={e => updateOptions({subreddit:e.target.value})} /></label>
                      <label>Flair ID (optional)<Input value={options.flairId ?? ""} onChange={e => updateOptions({flairId:e.target.value})} /></label>
                      <label>Submission link (optional)<Input type="url" value={options.linkUrl ?? ""} onChange={e => updateOptions({linkUrl:e.target.value})} /></label>
                    </>}
                    {account?.channel === "youtube" && <>
                      <Select value={options.privacyStatus ?? "private"} onValueChange={(privacyStatus: "public"|"private"|"unlisted") => updateOptions({privacyStatus})}>
                        <SelectTrigger aria-label="Visibility"><SelectValue /></SelectTrigger>
                        <SelectContent>{["private","public","unlisted"].map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                      </Select>
                      <label><input type="checkbox" checked={!!options.madeForKids} onChange={e => updateOptions({madeForKids:e.target.checked})} /> Made for kids</label>
                    </>}
                    {(account?.channel === "x" || account?.channel === "bluesky") && row.kind === "image" &&
                      <label>Image description<Input value={options.altText ?? ""} onChange={e => updateOptions({altText:e.target.value})} /></label>}
                    <Textarea
                      aria-label="Post content"
                      placeholder="Post content"
                      maxLength={account && !["x","bluesky"].includes(account.channel) ? postLimit(account.channel, row.kind) : undefined}
                      value={row.body}
                      onChange={(e) => edit(row, { body: e.target.value })}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={row.kind}
                        onValueChange={(kind: BatchRow["kind"]) => edit(row, { kind })}
                      >
                        <SelectTrigger aria-label="Format">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper">
                          {(formats ? formats.includes("text") : account?.channel !== "instagram") && (
                            <SelectItem value="text">Text</SelectItem>
                          )}
                          {(formats ? formats.includes("image") : account?.channel !== "linkedin") && (
                            <SelectItem value="image">Image</SelectItem>
                          )}
                          {(formats ? formats.includes("video") : account?.channel !== "linkedin") && (
                            <SelectItem value="video">
                              {account?.channel === "instagram" ? "Reel" : "Video"}
                            </SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                      <Button
                        className="ml-auto"
                        variant="outline"
                        size="sm"
                        disabled={full}
                        onClick={() =>
                          setRows([...rows.slice(0, i + 1), newRow(row), ...rows.slice(i + 1)])
                        }
                      >
                        <Copy /> Duplicate
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={rows.length === 1}
                        onClick={() => setRows(rows.filter((r) => r !== row))}
                      >
                        Remove
                      </Button>
                    </div>
                    {row.kind !== "text" && (
                      <label className="grid min-w-0 gap-1">
                        {row.filename && <small className="wrap-anywhere">{row.filename}</small>}
                        <Input
                          aria-label={formats ? "Library media URL" : "Public media URL"}
                          placeholder={formats ? "Choose an uploaded library item or paste its URL" : "Public HTTPS media URL"}
                          type="url"
                          maxLength={4096}
                          value={row.mediaUrl}
                          onChange={(e) => edit(row, { mediaUrl: e.target.value, filename: undefined })}
                        />
                      </label>
                    )}
                    {account?.channel === "instagram" && row.kind === "video" && (
                      <Input
                        aria-label="Reel cover URL"
                        placeholder="Optional cover · Public HTTPS JPEG URL"
                        type="url"
                        maxLength={4096}
                        value={row.coverUrl}
                        onChange={(e) => edit(row, { coverUrl: e.target.value })}
                      />
                    )}
                    {account?.channel === "instagram" &&
                      <AttachmentPicker key={account.id} account={account} value={row.flowVersionId}
                        fallback="No replies" onChange={flowVersionId => edit(row, { flowVersionId })} />}
                    {row.error && <p role="alert">{row.error}</p>}
                  </fieldset>
                );
              })}
        </div>
        <DialogFooter className="flex-wrap">
          {error && (
            <p className="w-full" role="alert">
              {error}
            </p>
          )}
          {review ? (
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => {
                setReview(undefined);
                setError("");
              }}
            >
              Back to edit
            </Button>
          ) : (
            <>
              <Input
                type="file"
                hidden
                ref={picker}
                multiple
                accept="image/jpeg,image/png,video/mp4,video/quicktime"
                onChange={(e) => {
                  void upload(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
              <Button
                variant="outline"
                disabled={!!busy || full}
                onClick={() => picker.current?.click()}
              >
                <Upload /> Upload files
              </Button>
              <Button
                variant="outline"
                disabled={!!busy || full}
                onClick={() => setRows([...rows, newRow()])}
              >
                <Plus /> Add post
              </Button>
            </>
          )}
          <Button disabled={!!busy} onClick={submit}>
            {busy ||
              (review ? `Schedule ${rows.length} post${rows.length === 1 ? "" : "s"}` : "Review posts")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
