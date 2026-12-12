"use client";

import { useActionState, useRef } from "react";
import { ArrowRight, CalendarDays, Check, Plus, X } from "lucide-react";
import { channels, names } from "../lib/channels";
import { signIn } from "./actions";
import { Brand, Icon, ThemeToggle } from "./art";

const schedule = [
  ["instagram", "A first look at the new collection", "Reel", "9:00 AM"],
  ["linkedin", "What we learned from our first launch", "Text", "11:30 AM"],
  ["threads", "Which color should we bring back?", "Image", "2:00 PM"],
  ["telegram", "Early access opens tonight", "Text", "6:30 PM"],
] as const;

const faq = [
  [
    "Can I connect multiple accounts?",
    "Yes. Add each profile in Accounts, then choose the destination for each post. Each Telegram chat counts as a separate destination.",
  ],
  [
    "When does a draft go live?",
    "Drafts stay private until you schedule or publish them. The planner shows times in your local time zone.",
  ],
  [
    "Which comments trigger replies?",
    "Only new top-level Instagram comments that match an enabled rule. You can limit a rule to a single post or Reel.",
  ],
  [
    "Can I use Postline with an AI assistant?",
    "Yes. Sign in and open MCP server to connect a trusted assistant. Its access token lets it manage accounts, publish posts and edit reply rules.",
  ],
];

export function Login() {
  const [error, action, busy] = useActionState(signIn, "");
  const dialog = useRef<HTMLDialogElement>(null);
  function open() {
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }

  return (
    <div className="landing">
      <header>
        <Brand />
        <nav aria-label="Features">
          <a href="#planner">Planner</a>
          <a href="#replies">Auto-replies</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div>
          <ThemeToggle />
          <button className="outline" onClick={open}>
            Sign in
          </button>
        </div>
      </header>
      <main>
        <section className="hero">
          <p className="eyebrow">Social media planner</p>
          <h1>
            Schedule your posts.
            <br />
            <span>Automate your replies.</span>
          </h1>
          <p className="lead">
            Plan a week of posts across four channels. Set keywords to reply to Instagram comments
            automatically, in public or by private message.
          </p>
          <div className="actions">
            <button className="primary" onClick={open}>
              Open workspace <ArrowRight />
            </button>
            <a className="outline" href="#planner">
              See how it works
            </a>
          </div>
          <div className="benefits">
            {["Private drafts", "Multiple accounts", "Your time zone"].map((text) => (
              <span key={text}>
                <Check />
                {text}
              </span>
            ))}
          </div>
          <div className="networks">
            {channels.map((c) => (
              <span key={c}>
                <Icon channel={c} />
                {names[c]}
              </span>
            ))}
          </div>
        </section>
        <section id="planner">
          <p className="eyebrow">Planner</p>
          <h2>
            Four channels.
            <br />
            <span>One schedule.</span>
          </h2>
          <p className="lead">
            Pick a profile, write your post and choose a time. Filter your calendar by account to
            see what’s going out next.
          </p>
          <div className="example">
            <div className="group">
              <article>
                <CalendarDays />
                <b>Upcoming posts</b>
                <small className="end">Example schedule</small>
              </article>
              {schedule.map(([channel, title, kind, time]) => (
                <article key={channel}>
                  <Icon channel={channel} />
                  <div>
                    <strong>{title}</strong>
                    <small>
                      {names[channel]} · {kind}
                    </small>
                  </div>
                  <time className="end">{time}</time>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section id="replies">
          <p className="eyebrow">Instagram auto-replies</p>
          <h2>
            They comment “link”.
            <br />
            <span>You send the details.</span>
          </h2>
          <p className="lead">
            Choose a post or Reel, set a keyword and write your reply. Enable the rule when you’re
            ready.
          </p>
          <div className="example conversation">
            <div className="group">
              <article>
                <Icon channel="instagram" />
                <b>New comment</b>
                <small className="end">Example rule</small>
              </article>
              <div>
                <p>
                  Can I get the <mark>link</mark> to the collection?
                </p>
                <small>Public reply</small>
                <p>Just sent it to your inbox!</p>
                <small>Private message</small>
                <p>Here’s the early access link → shop.example/early</p>
              </div>
            </div>
          </div>
        </section>
        <section id="faq">
          <p className="eyebrow">FAQ</p>
          <h2>Common questions.</h2>
          {faq.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Plus />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
      </main>
      <footer>
        <Brand />
        <button className="outline" onClick={open}>
          Sign in <ArrowRight />
        </button>
      </footer>
      <dialog
        ref={dialog}
        aria-labelledby="login-title"
        onClose={(e) => e.currentTarget.querySelector("form")?.reset()}
      >
        <form action={action}>
          <div className="heading">
            <Brand />
            <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </div>
          <h2 id="login-title">Welcome back</h2>
          <p>Sign in with your workspace owner account.</p>
          <label>
            Email
            <input
              required
              name="email"
              type="email"
              autoComplete="username"
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <input
              required
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
            <ArrowRight />
          </button>
        </form>
      </dialog>
    </div>
  );
}
