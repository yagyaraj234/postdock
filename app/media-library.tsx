import { useEffect, useRef, useState } from "react";
import { Images, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import { carouselLimit, instagramJpegLimit } from "../lib/channels";

type Item = { url: string; uploaded: number };
type Page = { items: Item[]; total: number };
const accept = { image: "image/jpeg,image/png", video: "video/mp4,video/quicktime", carousel: "image/jpeg", cover: "image/jpeg" };

export async function uploadMedia(file: File, signal?: AbortSignal): Promise<string> {
  if (file.size > 100 * 1024 * 1024) throw Error("Choose a file up to 100 MiB.");
  const res = await fetch("/api/media", { method: "POST", body: file, signal });
  if (res.status === 401) throw Error("Session expired. Reload to sign in.");
  if (res.status === 413) throw Error("Choose a file up to 100 MiB.");
  if (res.status === 415) throw Error("Choose a valid JPEG, PNG, MP4 or MOV file.");
  if (!res.ok) throw Error("Upload failed. Check storage and try again.");
  return (await res.json()).url;
}

type MediaLibraryProps = { onBusy: (busy: boolean) => void } & (
  | { kind: "image" | "video" | "cover"; mediaUrl: string; onChange: (url: string) => void }
  | { kind: "carousel"; mediaUrls: string[]; onChange: (urls: string[]) => void }
);

export function MediaLibrary(props: MediaLibraryProps) {
  const { kind, onBusy } = props;
  const carousel = props.kind === "carousel" ? props : undefined;
  const jpegOnly = kind === "carousel" || kind === "cover";
  const mediaUrl = props.kind === "carousel" ? "" : props.mediaUrl;
  const capacity = carousel ? Math.max(0, carouselLimit - carousel.mediaUrls.length) : 1;
  const format = { image: "JPEG or PNG", video: "MP4 or MOV", carousel: "JPEG", cover: "JPEG" }[kind];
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

  function select(urls: string[]) {
    if (props.kind === "carousel") {
      props.onChange([...props.mediaUrls, ...urls]);
      return;
    }
    const [url] = urls;
    props.onChange(url);
    setFailed("");
    setPreview(url);
    setPage(undefined);
  }

  async function load(files: File[] = [], start = 0) {
    if (current.current) return;
    if (files.length > capacity) {
      setError({ message: `Choose up to ${capacity} more files.` });
      return;
    }
    if (files.some((file) => !accept[kind].split(",").includes(file.type))) {
      setError({ message: `Choose ${format} files.` });
      return;
    }
    if (kind === "cover" && files.some((file) => file.size > instagramJpegLimit)) {
      setError({ message: "Choose a cover up to 8 MB." });
      return;
    }
    const uploading = files.length > 0;
    const uploaded: string[] = [];
    const controller = new AbortController();
    current.current = controller;
    setBusy(uploading ? "upload" : "browse");
    setError(undefined);
    onBusy(true);
    try {
      if (uploading) {
        for (const file of files) uploaded.push(await uploadMedia(file, controller.signal));
      } else {
        const res = await fetch("/api/media?kind=" + (jpegOnly ? "jpeg" : kind) + "&offset=" + start, {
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
          retryOffset: uploading ? undefined : start,
        });
    } finally {
      if (!controller.signal.aborted) {
        if (uploaded.length) select(uploaded);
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
          multiple={!!carousel}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void load(files);
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!!busy || !capacity}
          onClick={() => input.current?.click()}
        >
          {busy === "upload" ? <Spinner aria-label="Uploading" /> : <Upload />} Upload {carousel ? "slides" : kind}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!!busy}
          aria-label={kind === "cover" ? "Cover media library" : "Media library"}
          aria-expanded={!!page}
          onClick={() => (page ? setPage(undefined) : void load())}
        >
          {busy === "browse" ? <Spinner aria-label="Loading media" /> : <Images />} Media library
        </Button>
      </div>
      <small>
        {format}, up to {kind === "cover" ? "8 MB" : "100 MiB"} per file. Anyone with the upload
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
              <span>No {jpegOnly ? "JPEG" : kind} uploads yet.</span>
              <Button type="button" variant="outline" disabled={!!busy || !capacity} onClick={() => input.current?.click()}>
                Upload your first {carousel ? "slide" : kind}
              </Button>
            </div>
          )}
          {page.items.map(({ uploaded, url }) => (
            <Button
              key={url}
              variant="outline"
              type="button"
              disabled={!!busy || !capacity || carousel?.mediaUrls.includes(url)}
              className="h-auto min-w-0 flex-col px-1 py-1 text-xs whitespace-normal"
              aria-pressed={carousel ? carousel.mediaUrls.includes(url) : url === mediaUrl}
              onClick={() => {
                setError(undefined);
                select([url]);
              }}
            >
              {kind !== "video" ? (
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
          ) : kind !== "video" ? (
            <img
              className="h-56 w-full rounded bg-muted object-contain"
              alt={kind === "cover" ? "Cover preview" : "Image preview"}
              src={mediaUrl}
              onError={() => setFailed(mediaUrl)}
            />
          ) : (
            <video
              className="h-56 w-full rounded bg-muted"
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
