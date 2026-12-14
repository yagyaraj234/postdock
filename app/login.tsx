"use client";

import { useActionState, useState, useRef } from "react";
import { ArrowRight, CalendarDays, Check, MessagesSquare } from "lucide-react";
import { names } from "../lib/channels";
import { signIn } from "./actions";
import { PolicyLinks } from "./policy-links";
import { Brand, Icon, ThemeToggle } from "./art";

import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const schedule = [
  ["instagram", "A first look at the new collection", "Reel", "9:00 AM"],
  ["linkedin", "What we learned from our first launch", "Text", "11:30 AM"],
  ["threads", "Which color should we bring back?", "Image", "2:00 PM"],
  ["telegram", "Early access opens tonight", "Text", "6:30 PM"],
] as const;

const faq = [
  [
    "Can I connect multiple accounts?",
    "Yes. Add each profile in Connected accounts, then choose the destination for each post. Each Telegram chat counts as a separate destination.",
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
    "Can I use Postdock with an AI assistant?",
    "Yes. Sign in and open MCP server to connect a trusted assistant. Its access token lets it manage accounts, publish posts and edit reply rules.",
  ],
];

export function SignInForm() {
  const [error, action, busy] = useActionState(signIn, "");
  return (
    <form action={action}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </Field>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>
          {busy ? "Signing in…" : "Sign in"} <ArrowRight />
        </Button>
      </FieldGroup>
    </form>
  );
}
export function Login() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const signIn = (event: React.MouseEvent<HTMLButtonElement>) => {
    opener.current = event.currentTarget;
    setOpen(true);
  };
  return (
    <div className="mx-auto max-w-6xl px-5 sm:px-10">
      <header className="flex h-17 items-center justify-between border-b">
        <Brand />
        <nav aria-label="Features" className="hidden gap-7 text-muted-foreground sm:flex">
          <a href="#planner">Planner</a>
          <a href="#replies">Auto-replies</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button variant="outline" onClick={signIn}>
            Sign in
          </Button>
        </div>
      </header>
      <main className="divide-y">
        <section id="planner" className="grid items-center gap-10 py-14 md:py-24 lg:grid-cols-2">
          <div>
            <p className="mb-5 flex items-center gap-2 font-mono text-xs tracking-wider text-muted-foreground uppercase">
              <CalendarDays className="size-4" />
              Social media planner
            </p>
            <h1 className="text-[clamp(1.75rem,3.9vw,2.98rem)] leading-[1.05] font-semibold tracking-[-.055em]">
              Schedule your posts.
              <br />
              <span className="text-muted-foreground">Automate your replies.</span>
            </h1>
            <p className="mt-6 max-w-md text-base leading-relaxed text-muted-foreground">
              Plan your week across four channels. Reply to Instagram comments automatically, in
              public or by private message.
            </p>
            <Button className="mt-7" size="lg" onClick={signIn}>
              Open workspace <ArrowRight />
            </Button>
            <div className="mt-6 flex flex-wrap gap-3 text-xs text-muted-foreground">
              {["Private drafts", "Multiple accounts", "Your time zone"].map((label) => (
                <span key={label} className="flex items-center gap-1">
                  <Check className="size-3.5" />
                  {label}
                </span>
              ))}
            </div>
          </div>
          <div className="rounded-xl border bg-card shadow-xs">
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <CalendarDays className="size-4" />
              <strong>Upcoming posts</strong>
              <small className="ml-auto">Example</small>
            </div>
            <div className="grid grid-cols-7 gap-1 border-b p-3 text-center font-mono text-xs">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day, i) => (
                <div
                  key={day}
                  className={
                    i === 1
                      ? "rounded-md bg-primary py-2 text-primary-foreground"
                      : "py-2 text-muted-foreground"
                  }
                >
                  {day}
                  <div className="mt-1 text-sm">{i + 12}</div>
                </div>
              ))}
            </div>
            <div className="divide-y">
              {schedule.map(([channel, title, kind, time]) => (
                <article key={channel} className="flex items-center gap-3 px-4 py-3.5">
                  <Icon channel={channel} />
                  <div>
                    <div className="font-medium">{title}</div>
                    <small>
                      {names[channel]} · {kind}
                    </small>
                  </div>
                  <time className="ml-auto font-mono text-xs whitespace-nowrap text-muted-foreground">
                    {time}
                  </time>
                </article>
              ))}
            </div>
          </div>
        </section>
        <section id="replies" className="grid items-center gap-10 py-16 md:grid-cols-2">
          <div>
            <p className="mb-4 flex items-center gap-2 font-mono text-xs tracking-wider text-muted-foreground uppercase">
              <MessagesSquare className="size-4" />
              Instagram auto-replies
            </p>
            <h2 className="text-3xl font-semibold tracking-tight">
              They comment “link”.
              <br />
              You send the details.
            </h2>
            <p className="mt-4 max-w-sm text-muted-foreground">
              Choose a post or Reel, set a keyword and write your reply. Enable the rule when you’re
              ready.
            </p>
          </div>
          <article className="rounded-xl border bg-card p-5">
            <div className="mb-4 flex items-center gap-2">
              <Icon channel="instagram" />
              <strong>New comment</strong>
              <small className="ml-auto">Example rule</small>
            </div>
            <p>
              Can I get the{" "}
              <mark className="rounded-sm bg-primary/10 px-1 text-foreground">link</mark> to the
              collection?
            </p>
            <div className="mt-4 border-l-2 pl-4">
              <small>Public reply</small>
              <p className="mb-3">Just sent it to your inbox!</p>
              <small>Private message</small>
              <p>Here’s the early access link → shop.example/early</p>
            </div>
          </article>
        </section>
        <section id="faq" className="grid gap-8 py-16 md:grid-cols-[1fr_2fr]">
          <h2 className="text-2xl font-semibold tracking-tight">Common questions</h2>
          <Accordion type="single" collapsible>
            {faq.map(([question, answer]) => (
              <AccordionItem value={question} key={question}>
                <AccordionTrigger>{question}</AccordionTrigger>
                <AccordionContent>{answer}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      </main>
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t py-6">
        <Brand />
        <PolicyLinks />
        <Button variant="outline" onClick={signIn}>
          Sign in <ArrowRight />
        </Button>
      </footer>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="p-6"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          <DialogHeader>
            <Brand />
            <DialogTitle className="mt-4">Welcome back</DialogTitle>
            <DialogDescription>Sign in with your workspace owner account.</DialogDescription>
          </DialogHeader>
          <SignInForm />
          <PolicyLinks />
        </DialogContent>
      </Dialog>
    </div>
  );
}
