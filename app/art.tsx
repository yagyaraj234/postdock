import { Button } from "@/components/ui/button";
import { Moon, Sun } from "lucide-react";
import { siInstagram, siTelegram, siThreads, siYoutube, siReddit, siBluesky, siX } from "simple-icons";
import type { Channel } from "../lib/channels";
export function Brand() {
  return (
    <div className="brand">
      <svg width="20" height="20" viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="12" fill="currentColor" />
        <path fill="white" d="M6 18 34 7 23 34l-5-11 10-10-12 8z" />
      </svg>
      <span>Postdock</span>
    </div>
  );
}
export function Icon({ channel }: { channel: Channel }) {
  const path =
    channel === "linkedin"
      ? "M5 9h3v10H5zm1.5-5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6M10 9h3v1.4C14.6 7.8 20 8 20 13v6h-3.2v-5.3c0-3.2-3.6-2.8-3.6 0V19H10Z"
      : { instagram: siInstagram, telegram: siTelegram, threads: siThreads, youtube: siYoutube, reddit: siReddit, bluesky: siBluesky, x: siX }[channel].path;
  return (
    <span className={"icon " + channel}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d={path} />
      </svg>
    </span>
  );
}

export function setTheme(mode: string) {
  if (mode === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  try {
    if (mode === "system") localStorage.removeItem("postdock-theme");
    else localStorage.setItem("postdock-theme", mode);
  } catch {
    // Private browsing can block storage.
  }
}

export function ThemeToggle() {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="theme"
      aria-label="Toggle color theme"
      onClick={() =>
        setTheme(
          getComputedStyle(document.documentElement).colorScheme === "dark" ? "light" : "dark",
        )
      }
    >
      <Sun />
      <Moon />
    </Button>
  );
}

export function Artwork({ replies = false }: { replies?: boolean }) {
  return (
    <svg
      className="mb-4 w-44"
      viewBox="0 0 190 122"
      fill="var(--canvas)"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 63 83 19l99 53-78 46Z" fill="currentColor" />
      <path d="M11 52v9l96 51 74-43v-9" />
      <path d="M11 52 87 10l94 50-74 43Z" fill="var(--paper)" />
      <path d="M107 103v9M30 51l56-31 12 6-56 31z" fill="var(--wash)" />
      <g transform="matrix(1 .53 -.94 .54 86 8)">
        {replies ? (
          <>
            <path d="M23 31h48v21H44l-10 8v-8H23Z" fill="currentColor" />
            <path d="M44 58h44v20H76v8l-9-8H44Z" />
            <path d="M31 39h30m-30 6h19" stroke="var(--paper)" />
            <path d="M51 65h27m-27 6h16" />
          </>
        ) : (
          <>
            <path d="M34 19h52v52H34Z" />
            <path d="M34 33h52M47 33v38m13-38v38m13-38v38M34 46h52M34 59h52" opacity=".45" />
            <path d="M60 46h13v13H60Z" fill="currentColor" />
            <path d="M43 14v10m33-10v10" strokeWidth="3" strokeLinecap="round" />
          </>
        )}
      </g>
    </svg>
  );
}
