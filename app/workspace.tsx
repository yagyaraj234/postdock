"use client";
import { createContext, useContext, startTransition, useCallback, useEffect, useMemo, useState, useRef, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";

import {
  ArrowRight,
  Send,
  Clock3,
  Image as ImageIcon,
  Images,
  Video,
  Type,
} from "lucide-react";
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bodyLength } from "../lib/batch";
import { socialFormats } from "../lib/social/capabilities";
import { DashboardLoading } from "./dashboard-loading";
import { AttachmentPicker } from "./attachment-picker";
import { CommentTriggerFields, readCommentTrigger } from "./comment-trigger";
import { PostCover, type FlowPost } from "./flow-target";
import { PublicRepliesFields, readPublicReplies } from "./public-replies";
import { MediaLibrary } from "./media-library";
import { Icon } from "./art";
import { Navigation } from "./navigation";
import { pageForPath, pageUrl, type Page } from "./dashboard-pages";
import { AccountOption, accountStatus, type Removal } from "./collections";
import { change, media, planner } from "./actions";
import { carouselLimit, channels, type Channel, names, postLimit, plannerTabs as tabs } from "../lib/channels";
import type { Account, Post, Rule } from "../lib/schema";

type Tab = (typeof tabs)[number];

type Props = { children: React.ReactNode; accounts?: Account[]; readAt: number; rules?: Rule[]; email: string; displayName?: string; base: string; sidebarOpen?: boolean };
export const dateLabel = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
function localDate(d: Date) {
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function add(d: Date, n: number) {
  const day = new Date(d);
  day.setDate(day.getDate() + n);
  return day;
}
export function unconfirmed(p: Post) {
  return p.status === "failed" && /uncertain|interrupted|missing receipt/i.test(p.error ?? "");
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
  function mediaOption(label: string, value?: string, post?: FlowPost) {
    return (
      <Label
        key={value ?? "all"}
        className="relative grid min-w-0 cursor-pointer content-start gap-1 rounded-xl border p-2 text-xs font-normal hover:border-primary/60 has-checked:border-primary has-checked:ring-2 has-checked:ring-primary"
      >
        <span className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground">
          <PostCover post={post} decorative className="absolute inset-0 size-full object-cover" />
          <ImageIcon className="hidden size-5 only:block" />
        </span>
        <input
          type="radio"
          name="recentMedia"
          value={value ?? ""}
          checked={mediaId === value}
          onChange={(e) => selectMedia(e.currentTarget.value)}
          aria-label={value ? label + " · " + value : label}
          className="absolute top-3 right-3 size-4 cursor-pointer accent-primary"
        />
        <span className="line-clamp-2 wrap-anywhere">{label}</span>
        {value && <span className="wrap-anywhere text-muted-foreground">{value}</span>}
      </Label>
    );
  }
  async function load() {
    setLoading(true);
    try {
      const response = await media(id, true);
      if (chosen.current === id) setResult(response);
    } catch {
      if (chosen.current === id) setResult({ error: "Could not load Instagram posts. Try again." });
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
        <Button type="button" variant="link" aria-label="Browse recent posts and Reels" disabled={loading} onClick={load}>
          {loading && <Spinner aria-label="Loading recent posts" />}
          Browse recent posts and Reels
        </Button>
      )}
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.items &&
        (result.items.length ? (
          <div
            role="radiogroup"
            aria-label="Recent Instagram media"
            className="grid grid-cols-2 gap-2 sm:grid-cols-3"
          >
            {mediaOption("All posts and Reels")}
            {mediaId && !result.items.some((m) => m.id === mediaId) && mediaOption("Manual media ID", mediaId)}
            {result.items.map((m) => mediaOption(
              dateLabel(new Date(m.timestamp)) + " · " + (m.caption?.slice(0, 55) || m.permalink),
              m.id,
              m,
            ))}
          </div>
        ) : (
          <small>No recent posts or Reels found.</small>
        ))}
    </>
  );
}

function usePlanner(page: Page, accountsAvailable: boolean, readAt: number) {
  const [tab, setTab] = useState<Tab>("Upcoming");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Date>();
  const [date, setDate] = useState<Date>();
  const [query, setQuery] = useState("");
  const [newest, setNewest] = useState(false);
  const [calendar, showCalendar] = useState(true);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    setDate(new Date());
    showCalendar(localStorage.getItem("postdock:view") !== "list");
  }, []);
  const setCalendar = useCallback((on: boolean) => {
    showCalendar(on);
    localStorage.setItem("postdock:view", on ? "week" : "list");
  }, []);
  function reset() {
    setPicking(false);
    setQuery("");
    setSelected(undefined);
    setFilter("");
  }
  useEffect(() => {
    if (page !== "Planner") reset();
  }, [page]);
  // A slot click sets `selected` for the composer's default time; don't let it narrow a later search.
  useEffect(() => setSelected(undefined), [query]);
  // Keyed by the week's Monday, so "Today" or a save within the same week doesn't refetch it.
  const week = date && add(date, -((date.getDay() + 6) % 7)).toDateString();
  const monday = useMemo(() => (week ? new Date(week) : undefined), [week]);
  const scope = useMemo(() => {
    if (!monday || page !== "Planner") return;
    const start = new Date(monday);
    start.setHours(0, 0, 0, 0);
    // Search results read better as a list, like Google Calendar.
    const week = calendar && tab === "Upcoming" && !query.trim();
    return {
      tab, query, newest, filter, accountsAvailable, week,
      day: week ? undefined : selected && (selected.getDay() + 6) % 7,
      boundaries: Array.from({ length: 8 }, (_, i) => add(start, i)),
    };
  }, [monday, page, tab, query, newest, filter, selected, accountsAvailable, calendar]);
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
  const fresh = result && result.scope === scope && result.offset === offset;
  // Keep the last answer on screen while the next loads, so switching tabs never flashes a skeleton.
  const data = fresh ? result.data : result?.data;
  const loading = !fresh;
  // The scope the visible data belongs to; content renders against it, the toolbar against `scope`.
  const shown = fresh ? scope : result?.scope;
  const canPost = accountsAvailable && (scope ? !!data : result?.data !== null);
  return {
    date, setDate, monday, tab, setTab, filter, setFilter, selected, setSelected,
    query, setQuery, newest, setNewest, calendar, setCalendar, picking, setPicking,
    data, loading, shown, canPost, scope, setCursor, reset,
  };
}

const DashboardContext = createContext<{
  accounts?: Account[];
  rules?: Rule[];
  base: string;
  active: Account[];
  busy: boolean;
  planner: ReturnType<typeof usePlanner>;
  addAccount: (channel?: Channel) => void;
  automate: (rule?: Rule) => void;
  compose: (post?: Post) => void;
  duplicate: (post: Post) => Promise<void>;
  go: (page: Page) => void;
  setRemoval: (removal: Removal) => void;
} | null>(null);

export function useDashboard() {
  const dashboard = useContext(DashboardContext);
  if (!dashboard) throw new Error("Dashboard layout required");
  return dashboard;
}

export function Dashboard(props: Props) {
  const { accounts = [], rules, email, base, readAt } = props;
  const canAutomate = !!props.accounts && !!rules;
  const router = useRouter();
  const page = pageForPath(usePathname());
  const plan = usePlanner(page, !!props.accounts, readAt);
  const { data, canPost, filter, selected, picking, setFilter, setTab, setNewest, setDate, reset } = plan;
  const [modal, setModal] = useState<"post" | "account" | "rule" | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [removal, setRemoval] = useState<Removal>();
  const [channel, setChannel] = useState<Channel>("instagram");
  const [importing, setImporting] = useState(false);
  const [connecting, setConnecting] = useState<Channel>();
  const edited = useRef(false);
  // Keep the closing dialog's content on screen so it can animate out instead of vanishing.
  const lastModal = useRef(modal);
  if (modal) lastModal.current = modal;
  const view = modal ?? lastModal.current;
  const pickingProvider = modal === "account" && channel !== "telegram" && channel !== "bluesky" && !importing;
  const [editing, setEditing] = useState<Post>();
  const [destinations, setDestinations] = useState<Partial<Record<Channel, string>>>({});
  const [enabled, setEnabled] = useState(false);
  const [rule, setRule] = useState<Rule>();
  const [kind, setKind] = useState<Post["kind"]>("text");
  const [body, setBody] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState<string>();
  const [altByUrl, setAltByUrl] = useState<Record<string,string>>({});
  const [carouselUrls, setCarouselUrls] = useState("");
  const [isAiGenerated, setIsAiGenerated] = useState(false);
  const [isTrialReel, setIsTrialReel] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const uploading = uploadingMedia || uploadingCover;
  const [attachmentChanged, setAttachmentChanged] = useState(false);
  const [flowVersionId, setFlowVersionId] = useState<string>();
  const [attach, setAttach] = useState(false);
  const [mode, setMode] = useState("schedule");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const busy = !!pending;
  const [notice, setNotice] = useState("");
  const [requestId, setRequestId] = useState("");
  useEffect(() => {
    setError("");
    setModal(null);
    setRemoval(undefined);
    const query = new URLSearchParams(location.search);
    const flow = page === "Accounts" && query.get("connection");
    const provider = channels.find((c) => c === query.get("channel"));
    if (!flow) {
      setNotice("");
      return;
    }
    const platform = provider ? names[provider] : "Provider";
    if (flow === "success") setNotice("Account connected.");
    else if (flow === "selection")
      setNotice("Select exactly one Instagram account in Meta and try connecting again.");
    else if (flow === "subscription")
      setNotice("Instagram sign-in worked, but the account wasn't saved. Check the comments webhook and permissions in Meta, then reconnect.");
    else if (flow === "setup")
      setNotice(`${platform} sign-in isn't configured. Set the app ID and secret on the server, then restart Postdock.`);
    else if (flow === "denied")
      setNotice("Authorization cancelled. Use Add account to try again.");
    else if (flow === "expired")
      setNotice("Authorization expired or invalid. Start again from Add account.");
    else if (flow === "renewal")
      setNotice("LinkedIn did not grant renewal. Your account is unchanged. Disconnect first to remove renewal.");
    else setNotice(`Connection failed. Check ${platform} permissions and try again.`);
    router.replace(pageUrl("Accounts"));
  }, [page, router]);
  const missing = [
    !props.accounts && "accounts",
    // Only a failure of the current read; a stale one would vanish under the user's click on Retry.
    data === null && !plan.loading && "posts",
    !rules && "rules",
  ].filter(Boolean);
  const next = accounts.reduce((time, a) =>
    a.connected && a.expiresAt && +a.expiresAt > Date.now()
      ? Math.min(time, +a.expiresAt) : time, data?.next ?? Infinity);
  const refreshedAt = useRef(0);
  useEffect(() => {
    function refresh(event?: Event) {
      // Focus fires after every native picker closes; refreshing each time re-renders the whole page.
      if (event && Date.now() - refreshedAt.current < 30000) return;
      if (document.visibilityState !== "visible") return;
      refreshedAt.current = Date.now();
      router.refresh();
    }
    const wait = next - Date.now() + 2000;
    // A post stuck past its time would otherwise refresh every 5s forever.
    const timer = Number.isFinite(next)
      ? setTimeout(refresh, wait < 0 ? 60000 : Math.min(2e9, Math.max(5000, wait)))
      : undefined;
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [data, next, router]);
  if (!plan.date) return <DashboardLoading email={email} sidebarOpen={props.sidebarOpen} />;
  const active = accounts.filter((a) => accountStatus(a) === "Connected");
  const account = (id: string | null) => accounts.find((a) => a.id === id);
  const go = (value: Page) => {
    if (page !== value) router.push(pageUrl(value));
    reset();
    setError("");
    setNotice("");
  };
  function show(type: typeof modal) {
    edited.current = false;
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
    setAttachmentChanged(false);
    setFlowVersionId(undefined);
    setKind(c === "instagram" ? "image" : c === "youtube" ? "video" : "text");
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
    setCoverUrl(p?.coverUrl ?? undefined);
    setAltByUrl(Object.fromEntries((p?.mediaUrls ?? []).map((url,i) => [url,p?.providerOptions?.altTexts?.[i] ?? ""])));
    setCarouselUrls(p?.mediaUrls?.join("\n") ?? "");
    setIsAiGenerated(p?.isAiGenerated ?? false);
    setIsTrialReel(p?.isTrialReel ?? false);
    setEditing(p);
    setAttach(!!p?.automation);
    setFlowVersionId(p?.automation?.flowVersionId);
    setDestinations({});
    setRequestId(crypto.randomUUID());
    setMode("schedule");
    show("post");
  }
  function addAccount(c?: Channel) {
    if (busy || connecting) return;
    if (c && c !== "telegram" && c !== "bluesky") {
      if (modal === "rule" && edited.current &&
          !window.confirm("Leaving will discard your unsaved rule changes. Continue to " + names[c] + "?")) return;
      setConnecting(c);
      window.addEventListener("pageshow", () => setConnecting(undefined), { once: true });
      location.assign("/api/connect/" + c);
      return;
    }
    setImporting(false);
    choose(c ?? "instagram");
    show("account");
  }
  function automate(r?: Rule) {
    setRule(r);
    setRequestId(crypto.randomUUID());
    setEnabled(r?.enabled ?? false);
    show("rule");
  }
  const needsRemoval = modal === "post" && !!editing?.automation?.flowVersionId && !attach && !attachmentChanged;
  const disabled = !props.accounts || needsRemoval || (modal === "post" && !canPost) || (modal === "rule" && !canAutomate);
  async function mutate(action: string, data: unknown, intent = action) {
    setPending(intent);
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
      setPending("");
    }
  }
  async function duplicate(p: Post) {
    if (unconfirmed(p) && !window.confirm(
      "This post may already be live. Have you checked the platform? Continuing creates a private draft only."
    )) return;
    const saved = await mutate("post", {
      channel: p.channel, kind: p.kind, body: p.body, mediaUrl: p.mediaUrl ?? undefined,
      providerOptions: p.providerOptions ?? undefined,
      coverUrl: p.coverUrl ?? undefined,
      mediaUrls: p.kind === "carousel" ? p.mediaUrls ?? [] : undefined,
      isAiGenerated: p.channel === "instagram" ? p.isAiGenerated : undefined,
      isTrialReel: p.isTrialReel,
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
    if (busy || uploading || disabled || pickingProvider) return;
    if (modal === "account") {
      if (await (channel === "bluesky" && !importing
        ? mutate("connectBluesky", {identifier: value("identifier"), password: value("token")})
        : mutate("connect", { channel, token: value("token"), chatId: value("chatId") })))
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
          trigger: readCommentTrigger(form),
          mediaId,
          profileWide: enabled && !mediaId,
          dm: value("dm"),
          publicReplies: readPublicReplies(form),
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
          providerOptions: channel === "youtube" ? {
            title: value("title"), privacyStatus: value("privacyStatus"), madeForKids: form.has("madeForKids"),
          } : channel === "reddit" ? {
            title: value("title"), subreddit: value("subreddit"), flairId: value("flairId"), linkUrl: value("linkUrl"),
          } : (channel === "bluesky" || channel === "x") && kind === "image" ? { altText: value("altText") } : (channel === "bluesky" || channel === "x") && kind === "carousel" ? { altTexts: slides.map(url => altByUrl[url] ?? "") } : undefined,
          mediaUrl: value("mediaUrl") ?? (editing?.mediaUrl && (kind === "image" || kind === "video") ? null : undefined),
          coverUrl: reel && coverUrl !== undefined ? coverUrl.trim() || null : undefined,
          mediaUrls: kind === "carousel" && (slides.length || !editing?.r2Media?.length) ? slides : undefined,
          isAiGenerated: channel === "instagram" && kind !== "text" ? isAiGenerated : undefined,
          // The toggle only shows for a Reel, so a hidden toggle never carries trial intent.
          isTrialReel: reel && isTrialReel,
          automation: attach && flowVersionId
            ? attachmentChanged ? { enabled: true, flowVersionId } : undefined
            : attach && !draft && channel === "instagram"
            ? { trigger: readCommentTrigger(form), publicReplies: readPublicReplies(form), dm: value("dm"), enabled: true }
            : null,
          action: draft ? "draft" : mode,
          scheduledAt,
        }, draft ? "draft" : mode)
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
  const held = editing?.status === "held";
  const max = postLimit(channel, kind);
  const preferredAccount = editing?.accountId ?? filter;
  const postAccount = destinations[channel] ?? (preferredAccount || (connected.length === 1 ? connected[0].id : ""));
  const postProfile = connected.find(a => a.id === postAccount);
  const confirmLabel =
    removal?.action === "cancel"
      ? "Cancel post"
      : removal?.action === "delete"
        ? "Delete rule"
        : "Disconnect";
  const progress = connecting && (
    <p role="status" className="flex items-center gap-2 p-4">
      <Spinner /> Connecting to {names[connecting]}…
    </p>
  );
  const slides = carouselUrls.split("\n").map((url) => url.trim()).filter(Boolean);
  const reel = channel === "instagram" && kind === "video";
  const uploads = editing?.kind === kind && editing.channel === channel &&
    editing.accountId === (destinations[channel] ?? preferredAccount) ? editing.r2Media : undefined;
  const retainedMedia = !(kind === "carousel" ? slides.length : mediaUrl) &&
    uploads?.filter((file) => file.role !== "cover").length;
  const retainedCover = coverUrl === undefined && uploads?.some((file) => file.role === "cover");
  const retry = missing.length > 0 && (
    <div role="alert" className="flex items-center gap-3 border-b p-4">
      Could not load {missing.join(", ")}.
      <Button type="button" variant="outline" onClick={() => router.refresh()}>Retry</Button>
    </div>
  );
  return (
    <SidebarProvider defaultOpen={props.sidebarOpen}>
      <Toaster position="bottom-center" />
      <Navigation
        page={page}
        email={email}
        displayName={props.displayName}
        active={props.accounts && active}
        selectedChannel={page === "Planner" ? filter : ""}
        go={go}
        blocked={!!modal || !!removal || busy || picking}
        count={
          page === "Planner"
            ? plan.shown?.week ? data?.counts[plan.shown.tab] : data?.total
            : page === "Automations"
              ? rules?.length
              : page === "Accounts"
                ? props.accounts && active.length
                : undefined
        }
        actions={{
          Planner: { label: "New post", disabled: !canPost, run: () => compose() },
          Accounts: { label: "Add account", disabled: !props.accounts, run: () => addAccount() },
          Automations: { label: "New rule", disabled: !canAutomate, run: () => automate() },
        }}
        selectChannel={(c) => {
          if (!active.some((a) => a.channel === c)) return addAccount(c);
          go("Planner");
          setFilter(c);
        }}
      >
        <main className="min-w-0">
          {!modal && progress}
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
          <DashboardContext value={{
            accounts: props.accounts, rules, base, active, busy, planner: plan,
            addAccount, automate, compose, duplicate, go, setRemoval,
          }}>
            {props.children}
          </DashboardContext>
        </main>
      </Navigation>

      <AlertDialog
        open={!!removal}
        onOpenChange={(v) => {
          if (!v && !busy) setRemoval(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmLabel}?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              {removal?.name.slice(0, 120)}
              {removal && removal.name.length > 120 ? "…" : ""}
              {removal?.action === "disconnect"
                ? " — Disconnecting removes the stored credentials, cancels queued posts and pauses this account’s rules. In-flight posts may still publish."
                : removal?.action === "delete"
                  ? " — This permanently removes the reply rule."
                  : " — This post will move to Cancelled."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Go back</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy || (removal?.action === "cancel" ? !data : removal?.action === "delete" ? !rules : !props.accounts)}
              onClick={async (event) => {
                if (!removal || busy) return;
                if (removal.action === "disconnect") {
                  event.preventDefault();
                  await mutate("disconnect", { id: removal.id });
                  setRemoval(undefined);
                } else {
                  void mutate(removal.action, { id: removal.id, revision: removal.revision });
                }
              }}
            >
              {busy && removal?.action === "disconnect" ? <><Spinner aria-hidden /> Disconnecting…</> : confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {view && (
        <Dialog
          open={!!modal}
          onOpenChange={(v) => {
            if (!v && !busy) show(null);
          }}
        >
          <DialogContent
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
            <DialogHeader>
              <DialogTitle>
                {view === "post"
                  ? editing
                    ? held
                      ? "Reschedule held post"
                      : "Edit post"
                    : "New post"
                  : view === "account"
                    ? "Connect account"
                    : rule
                      ? "Edit rule"
                      : "New reply rule"}
              </DialogTitle>
              <DialogDescription>
                {view === "rule"
                  ? "Reply to new top-level Instagram comments."
                  : view === "post"
                    ? held
                      ? "Choose a new publication time for this post."
                      : "Choose a destination or keep your draft private."
                    : pickingProvider
                      ? "Choose the platform you want to connect."
                      : "Postdock checks the profile and encrypts the token before saving it."}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submit} onChange={() => { edited.current = true; }}>
              {progress}
              {disabled && retry}
              <FieldGroup>
                {pickingProvider && (
                  <>
                    {channels.map((c) => (
                      <Button
                        key={c}
                        type="button"
                        variant="outline"
                        size="lg"
                        className="justify-start"
                        disabled={!!connecting || disabled}
                        onClick={() => addAccount(c)}
                      >
                        <Icon channel={c} />
                        {names[c]}
                        <ArrowRight className="ml-auto" />
                      </Button>
                    ))}
                    <div className="mt-2 border-t pt-3">
                      <small>Advanced</small>
                      <Button type="button" variant="link" onClick={() => setImporting(true)}>
                        Use an access token
                      </Button>
                    </div>
                  </>
                )}
                {(view === "post" || (view === "account" && importing)) && (
                  <div className="platforms">
                    {channels.filter((c) => view === "post" || c !== "telegram").map((c) => (
                      <Button
                        variant="outline"
                        type="button"
                        aria-pressed={channel === c}
                        key={c}
                        disabled={busy || uploading}
                        onClick={channel === c ? undefined : () => choose(c)}
                      >
                        <Icon channel={c} />
                        {names[c]}
                      </Button>
                    ))}
                  </div>
                )}
                {view === "account" && !pickingProvider && (
                  <div key={channel} className="grid gap-4">
                    <label>
                      {channel === "telegram" ? "Bot token" : channel === "bluesky" && !importing ? "Bluesky app password" : names[channel] + " token"}
                      <Input type="password" name="token" autoComplete="off" required />
                    </label>
                    {channel === "bluesky" && !importing && <label>Bluesky handle<Input name="identifier" required autoComplete="username" /></label>}
                    {channel === "telegram" && (
                      <label>
                        Chat ID or @channel
                        <Input required name="chatId" />
                      </label>
                    )}
                    <Button type="button" variant="link" disabled={busy} onClick={() => addAccount()}>
                      Back to platforms
                    </Button>
                  </div>
                )}
                {view === "rule" && (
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
                    <CommentTriggerFields keyword={rule?.keyword} trigger={rule?.trigger} />

                    <PublicRepliesFields replies={rule?.publicReplies ?? (rule?.reply ? [rule.reply] : undefined)} />
                    <label>
                      Private message
                      <Textarea name="dm" placeholder="Here are the links: https://example.com/…" defaultValue={rule?.dm ?? ""} />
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
                {view === "post" && (
                  <>
                    {connected.length || !props.accounts ? (
                      <AccountPicker
                        key={channel}
                        profiles={connected}
                        initial={postAccount}
                        onChange={(id) => {
                          setAttach(false);
                          setAttachmentChanged(false);
                          setFlowVersionId(undefined);
                          setDestinations({ ...destinations, [channel]: id });
                        }}
                      />
                    ) : (
                      <p>
                        Connect {names[channel]} in Connected accounts to publish.
                        {!held && " You can save a draft now."}
                      </p>
                    )}
                    {(channel === "youtube" || channel === "reddit") && <div className="grid gap-3" key={channel}>
                      <label>{channel === "youtube" ? "Video title" : "Submission title"}
                        <Input name="title" defaultValue={editing?.providerOptions?.title} />
                      </label>
                      {channel === "youtube" ? <>
                        <Field><FieldLabel htmlFor="visibility">Visibility</FieldLabel>
                          <Select name="privacyStatus" defaultValue={editing?.providerOptions?.privacyStatus ?? "private"}>
                            <SelectTrigger id="visibility"><SelectValue /></SelectTrigger>
                            <SelectContent>{["private", "unlisted", "public"].map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                          </Select>
                        </Field>
                        <label><input type="checkbox" name="madeForKids" defaultChecked={editing?.providerOptions?.madeForKids} /> Made for kids</label>
                      </> : <>
                        <label>Subreddit<Input name="subreddit" defaultValue={editing?.providerOptions?.subreddit} /></label>
                        <label>Flair ID (optional)<Input name="flairId" defaultValue={editing?.providerOptions?.flairId} /></label>
                        <label>Submission link (optional)<Input type="url" name="linkUrl" defaultValue={editing?.providerOptions?.linkUrl} /></label>
                      </>}
                    </div>}
                    {(channel === "bluesky" || channel === "x") && kind === "image" && <label>Image description<Input name="altText" defaultValue={editing?.providerOptions?.altText} /></label>}
                    <label>
                      {channel === "youtube" ? "Video description" : "Post content"}
                      <Textarea
                        rows={5}
                        name="body"
                        required={!(["youtube", "reddit"].includes(channel) || (["bluesky", "x"].includes(channel) && kind !== "text"))}
                        placeholder="What’s on your mind?"
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                      />
                    </label>
                    <div className="types">
                      {(["text", "image", "video", "carousel"] as const).map((k) => {
                        const Glyph = { text: Type, image: ImageIcon, video: Video, carousel: Images }[k];
                        const formats = socialFormats(channel);
                        if (formats ? !formats.includes(k) : (channel === "linkedin" && k !== "text") || (k === "carousel" && channel !== "instagram")) return null;
                        return (
                          <Button
                            variant="outline"
                            type="button"
                            key={k}
                            aria-pressed={kind === k}
                            disabled={uploading}
                            onClick={() => setKind(k)}
                          >
                            <Glyph />
                            {channel === "instagram" && k === "video" ? "Reel" : k === "carousel" ? "Carousel" : k}
                          </Button>
                        );
                      })}
                      <small>
                        {bodyLength(channel, body)} / {max}
                      </small>
                    </div>
                    {!!retainedMedia && (
                      <small>{retainedMedia} private {retainedMedia === 1 ? "upload" : "uploads"} attached. Adding new media replaces the uploads.</small>
                    )}
                    {(kind === "image" || kind === "video") && (
                      <label>
                        {socialFormats(channel) ? "Library" : "Public"} {kind} URL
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
                        onChange={setMediaUrl} onBusy={setUploadingMedia} />
                    )}
                    {kind === "carousel" && (
                      <Field>
                        <FieldLabel htmlFor="carousel-urls">Carousel slides</FieldLabel>
                        <Textarea
                          id="carousel-urls"
                          name="mediaUrls"
                          rows={5}
                          aria-describedby="carousel-help"
                          disabled={uploading}
                          placeholder="https://example.com/slide-1.jpg"
                          value={carouselUrls}
                          onChange={(e) => setCarouselUrls(e.target.value)}
                        />
                        <small id="carousel-help">{channel === "instagram" ? `Add 2–${carouselLimit} publicly accessible JPEG URLs` : "Choose 2–4 library images"}, one per line in slide order. {slides.length} added.</small>
                        {(channel === "x" || channel === "bluesky") && slides.map((url, i) => <label key={url + i}>Image {i + 1} description<Input value={altByUrl[url] ?? ""} onChange={event => setAltByUrl({...altByUrl, [url]:event.target.value})} /></label>)}
                        <MediaLibrary kind="carousel" mediaUrls={slides}
                          onChange={(urls) => setCarouselUrls(urls.join("\n"))} onBusy={setUploadingMedia} />
                      </Field>
                    )}
                    {channel === "instagram" && (
                      <>
                        {reel && (
                          <Field>
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <FieldLabel htmlFor="cover-url">Cover image URL (optional)</FieldLabel>
                              {(coverUrl || retainedCover) && (
                                <Button type="button" variant="link" size="sm" disabled={uploading}
                                  onClick={() => setCoverUrl("")}>Remove cover</Button>
                              )}
                            </div>
                            {retainedCover && <small>Private cover attached. Adding a cover replaces it.</small>}
                            <Input
                              id="cover-url"
                              name="coverUrl"
                              type="url"
                              disabled={uploading}
                              placeholder="https://example.com/cover.jpg"
                              value={coverUrl ?? ""}
                              onChange={(e) => setCoverUrl(e.target.value)}
                            />
                            <MediaLibrary kind="cover" mediaUrl={coverUrl ?? ""}
                              onChange={setCoverUrl} onBusy={setUploadingCover} />
                          </Field>
                        )}
                        {reel && (
                          <Field>
                            <div className="flex items-center gap-2">
                              <Switch id="trial-reel" checked={isTrialReel} onCheckedChange={setIsTrialReel}
                                aria-describedby="trial-reel-help" />
                              <FieldLabel htmlFor="trial-reel">Trial Reel</FieldLabel>
                            </div>
                            <small id="trial-reel-help">Instagram shows trials to non-followers first. Check that Trial is available in the Instagram app for this profile. Share with everyone manually in Instagram.</small>
                          </Field>
                        )}
                        {kind !== "text" && (
                          <Field orientation="horizontal">
                            <Switch id="is-ai-generated" checked={isAiGenerated} onCheckedChange={setIsAiGenerated} />
                            <FieldLabel htmlFor="is-ai-generated">Label as AI-generated</FieldLabel>
                          </Field>
                        )}
                        <Field orientation="horizontal">
                          <Switch id="attach" checked={attach} onCheckedChange={on => {
                            setAttach(on);
                            if (!on && editing?.accountId === postAccount) setAttachmentChanged(true);
                          }} />
                          <FieldLabel htmlFor="attach">Enable replies when this post publishes</FieldLabel>
                        </Field>
                        {attach && (
                          <div className="grid gap-3 rounded-lg border p-3">
                            {postProfile &&
                              <AttachmentPicker key={postAccount} account={postProfile} value={flowVersionId}
                                fallback="Write a direct reply" onChange={version => {
                                  setFlowVersionId(version);
                                  setAttachmentChanged(true);
                                }} />}
                            {!flowVersionId && <>
                              <small>
                                {!held && "Turn off replies to save as a draft. "}
                                This rule applies to new top-level comments on this post.
                              </small>
                              <CommentTriggerFields keyword={editing?.automation?.keyword} trigger={editing?.automation?.trigger} />
                              <PublicRepliesFields replies={editing?.automation?.publicReplies ??
                                (editing?.automation?.reply ? [editing.automation.reply] : undefined)} />
                              <label>
                                Private message
                                <Textarea name="dm" maxLength={1000} placeholder="Here are the links: https://example.com/…" defaultValue={editing?.automation?.dm} />
                              </label>
                            </>}
                          </div>
                        )}
                      </>
                    )}
                    {needsRemoval && <div>
                      The previous flow belongs to the original profile. Choose a replacement or remove it.
                      <Button type="button" variant="outline" onClick={() => setAttachmentChanged(true)}>Remove previous flow</Button>
                    </div>}
                    {body.trim() && (
                      <details className="rounded-lg border p-3">
                        <summary>Preview on {names[channel]}</summary>
                        <div className="mt-3 flex gap-3">
                          <Icon channel={channel} />
                          <p className="whitespace-pre-wrap wrap-anywhere">{body}</p>
                        </div>
                      </details>
                    )}
                    {!held && (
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
                    )}
                    <label hidden={mode !== "schedule"}>
                      Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                      <Input
                        type="datetime-local"
                        disabled={mode !== "schedule"}
                        name="time"
                        required={held}
                        defaultValue={held ? "" : localDate(initialTime)}
                      />
                    </label>
                  </>
                )}
              </FieldGroup>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>
                    {error}{" "}
                    {((view === "post" && editing) || (view === "rule" && rule)) && (
                      <a href={pageUrl(page)} target="_blank" rel="noopener noreferrer">
                        Review latest in a new tab
                      </a>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              {!pickingProvider && <footer>
                {view === "post" && editing && ["draft", "scheduled", "held"].includes(editing.status) && (
                  <Button type="button" variant="ghost" className="mr-auto text-destructive" disabled={busy}
                    onClick={() => {
                      const { id, revision, body } = editing;
                      show(null);
                      setRemoval({ action: "cancel", id, revision, name: body });
                    }}>
                    Cancel post
                  </Button>
                )}
                {view === "post" && !held && (
                  <Button disabled={busy || uploading || disabled || (attach && !flowVersionId)} variant="outline" type="submit" value="draft">
                    {pending === "draft" && <Spinner aria-hidden />}
                    {pending === "draft" ? "Saving draft…" : "Save draft"}
                  </Button>
                )}
                <Button type="submit" disabled={busy || uploading || disabled || (view === "post" && !connected.length)}>
                  {busy && pending !== "draft" && <Spinner aria-hidden />}
                  {busy && pending !== "draft"
                    ? "Saving…"
                    : view === "account"
                      ? importing ? "Import token" : "Connect"
                      : view === "rule"
                        ? "Save rule"
                        : mode === "publish"
                          ? "Publish now"
                          : held
                            ? "Reschedule post"
                            : "Schedule post"}
                </Button>
              </footer>}
            </form>
          </DialogContent>
        </Dialog>
      )}
    </SidebarProvider>
  );
}
