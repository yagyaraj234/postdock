import { useEffect, useRef, useState } from "react";
import { Images, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";

type Item = { url: string; uploaded: number };
type Page = { items: Item[]; total: number };
const accept = { image: "image/jpeg,image/png", video: "video/mp4,video/quicktime" };

export async function uploadMedia(file: File, signal?: AbortSignal): Promise<string> {
  if (file.size > 100 * 1024 * 1024) throw Error("Choose a file up to 100 MiB.");
  const res = await fetch("/api/media", { method: "POST", body: file, signal });
  if (res.status === 401) throw Error("Session expired. Reload to sign in.");
  if (res.status === 413) throw Error("Choose a file up to 100 MiB.");
  if (res.status === 415) throw Error("Choose a valid JPEG, PNG, MP4 or MOV file.");
  if (!res.ok) throw Error("Upload failed. Check storage and try again.");
  return (await res.json()).url;
}

export function MediaLibrary({
  kind,
  mediaUrl,
  onChange,
  onBusy,
}: {
  kind: "image" | "video";
  mediaUrl: string;
  onChange: (url: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"upload" | "browse">();
  const [error, setError] = useState<{ message: string; retryOffset?: number }>();
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [preview, setPreview] = useState("");
  const [failed, setFailed] = useState("");
  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
      onBusy(false);
    },
    [kind, onBusy],
  );

  function select(url: string) {
    onChange(url);
    setError(undefined);
    setFailed("");
    setPreview(url);
    setPage(undefined);
  }

  async function load(file?: File, start = 0) {
    if (current.current) return;
    if (file && !accept[kind].split(",").includes(file.type)) {
      setError({ message: kind === "image" ? "Choose a JPEG or PNG image." : "Choose an MP4 or MOV video." });
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    setBusy(file ? "upload" : "browse");
    setError(undefined);
    onBusy(true);
    try {
      if (file) {
        const url = await uploadMedia(file, controller.signal);
        if (!controller.signal.aborted) select(url);
      } else {
        const res = await fetch("/api/media?kind=" + kind + "&offset=" + start, {
          signal: controller.signal,
        });
        if (!res.ok) throw Error("Cannot load media. Check your session and try again.");
        setPage(await res.json());
        setOffset(start);
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setError({
          message: e instanceof Error ? e.message : "Media unavailable. Try again.",
          retryOffset: file ? undefined : start,
        });
    } finally {
      if (!controller.signal.aborted) {
        current.current = null;
        setBusy(undefined);
        onBusy(false);
      }
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap gap-2">
        <Input
          type="file"
          hidden
          ref={input}
          accept={accept[kind]}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!!busy}
          onClick={() => input.current?.click()}
        >
          {busy === "upload" ? <Spinner aria-label="Uploading" /> : <Upload />} Upload {kind}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!!busy}
          aria-label="Media library"
          aria-expanded={!!page}
          onClick={() => (page ? setPage(undefined) : void load())}
        >
          {busy === "browse" ? <Spinner aria-label="Loading media" /> : <Images />} Media library
        </Button>
      </div>
      <small>
        {kind === "image" ? "JPEG or PNG" : "MP4 or MOV"}, up to 100 MiB. Anyone with the upload
        link can view the file.
      </small>
      {busy === "browse" && !page && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2">
          <small>{error.message}</small>
          {error.retryOffset !== undefined && (
            <Button type="button" variant="outline" size="sm" onClick={() => load(undefined, error.retryOffset)}>
              Retry
            </Button>
          )}
        </div>
      )}
      {page && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-3">
          {!page.items.length && (
            <div className="col-span-full grid justify-items-center gap-2 py-4">
              <span>No {kind} uploads yet.</span>
              <Button type="button" variant="outline" disabled={!!busy} onClick={() => input.current?.click()}>
                Upload your first {kind}
              </Button>
            </div>
          )}
          {page.items.map(({ uploaded, url }) => (
            <Button
              key={url}
              variant="outline"
              type="button"
              disabled={!!busy}
              className="h-auto min-w-0 flex-col px-1 py-1 text-xs whitespace-normal"
              aria-pressed={url === mediaUrl}
              onClick={() => select(url)}
            >
              {kind === "image" ? (
                <img className="h-20 w-full object-contain" alt="" loading="lazy" src={url} />
              ) : (
                <video muted preload="metadata" className="h-20 w-full object-contain" src={url} />
              )}
              {new Date(uploaded).toLocaleString()}
            </Button>
          ))}
          <div className="col-span-full flex flex-wrap gap-2">
            {offset > 0 && (
              <Button
                variant="outline"
                type="button"
                disabled={!!busy}
                onClick={() => load(undefined, offset - 12)}
              >
                Previous uploads
              </Button>
            )}
            {offset + page.items.length < page.total && (
              <Button
                variant="outline"
                type="button"
                disabled={!!busy}
                onClick={() => load(undefined, offset + 12)}
              >
                More uploads
              </Button>
            )}
          </div>
        </div>
      )}
      {mediaUrl && mediaUrl === preview ? (
        <>
          {mediaUrl.startsWith("http://") && (
            <small>Local preview only. Providers need a public HTTPS URL.</small>
          )}
          {failed === mediaUrl ? (
            <small role="status">Preview unavailable. Check the format and URL.</small>
          ) : kind === "image" ? (
            <img
              className="max-h-56 w-full object-contain"
              alt="Image preview"
              src={mediaUrl}
              onError={() => setFailed(mediaUrl)}
            />
          ) : (
            <video
              className="max-h-56 w-full"
              controls
              preload="metadata"
              aria-label="Video preview"
              src={mediaUrl}
              onError={() => setFailed(mediaUrl)}
            />
          )}
        </>
      ) : (
        (/^https:\/\//i.test(mediaUrl) ||
          (typeof window !== "undefined" &&
            mediaUrl.startsWith(location.origin + "/api/media/"))) && (
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              setFailed("");
              setPreview(mediaUrl);
            }}
          >
            Preview {kind}
          </Button>
        )
      )}
    </div>
  );
}
