import { Moon, Sun } from "lucide-react";
import { siInstagram, siTelegram, siThreads } from "simple-icons";
import type { Channel } from "../lib/channels";
export function Brand() {
  return (
    <div className="brand">
      <svg width="20" height="20" viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="12" fill="currentColor" />
        <path fill="white" d="M6 18 34 7 23 34l-5-11 10-10-12 8z" />
      </svg>
      <span>
        Post<span>line</span>
      </span>
    </div>
  );
}
export function Icon({ channel }: { channel: Channel }) {
  const path =
    channel === "linkedin"
      ? "M5 9h3v10H5zm1.5-5a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6M10 9h3v1.4C14.6 7.8 20 8 20 13v6h-3.2v-5.3c0-3.2-3.6-2.8-3.6 0V19H10Z"
      : { instagram: siInstagram, telegram: siTelegram, threads: siThreads }[channel].path;
  return (
    <span className={"icon " + channel}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d={path} />
      </svg>
    </span>
  );
}

export function ThemeToggle() {
  return (
    <button
      type="button"
      className="theme"
      aria-label="Toggle color theme"
      title="Toggle color theme"
      onClick={() => {
        const root = document.documentElement;
        const mode = getComputedStyle(root).colorScheme === "dark" ? "light" : "dark";
        root.dataset.theme = mode;
        try {
          localStorage.setItem("postline-theme", mode);
        } catch {
          // Private browsing can block storage.
        }
      }}
    >
      <Sun />
      <Moon />
    </button>
  );
}

export function Artwork() {
  return (
    <svg
      className="art"
      viewBox="0 0 190 96"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M17 86q61-2 100 0m8 0h14" opacity=".22" />
      <path
        d="M31 64C-6 53 36 9 63 26s-3 31-6 13S99 5 124 23"
        stroke="var(--accent)"
        strokeDasharray="3 5"
      />
      <circle cx="71" cy="51" r="8" />
      <path d="M73 59l5 13-11 13h-4m15-13 12 6-2 6h4M75 62q10-1 15-11m-15 12-14 8m13-22h.5m1 5 2-1" />
      <g stroke="var(--accent)">
        <path d="m112 37 51-24-19 38-10-15z" fill="var(--soft)" />
        <path d="m134 36 29-23-34 21-1 12 6-10m-30 7-7 4m12 1-5 4" />
      </g>
    </svg>
  );
}
