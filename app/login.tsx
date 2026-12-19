"use client";

import { useActionState, useState, useRef } from "react";
import { ArrowRight, CalendarDays, Check, MessagesSquare } from "lucide-react";
import { names } from "../lib/channels";
import { signIn } from "./actions";
import { authClient, authError } from "../lib/auth-client";
import {
  PUBLIC_SIGNUP_PRIVACY_VERSION,
  PUBLIC_SIGNUP_TERMS_VERSION,
} from "../lib/public-signup";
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
    "Yes. Sign in and open MCP server to connect a trusted assistant. The permissions you grant determine what it can view or do.",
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
function SignUpForm() {
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await authClient.signUp.email({
        name: String(form.get("name") ?? ""),
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
        ageConfirmed: form.get("age") === "13+",
        termsVersion: PUBLIC_SIGNUP_TERMS_VERSION,
        privacyVersion: PUBLIC_SIGNUP_PRIVACY_VERSION,
        callbackURL: window.location.origin,
      });
      const error = authError(result);
      if (error) return setError(error || "Could not create the account.");
      setMessage("Check your email to verify your account before signing in.");
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="signup-name">Name</FieldLabel>
          <Input id="signup-name" name="name" autoComplete="name" required maxLength={80} />
        </Field>
        <Field>
          <FieldLabel htmlFor="signup-email">Email</FieldLabel>
          <Input id="signup-email" name="email" type="email" autoComplete="username" required />
        </Field>
        <Field>
          <FieldLabel htmlFor="signup-password">Password</FieldLabel>
          <Input id="signup-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="age" value="13+" required />
          <span>I am at least 13 years old.</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="terms" required />
          <span>I accept the <a className="underline" href="/terms">Terms</a> and <a className="underline" href="/privacy">Privacy Policy</a>.</span>
        </label>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        <Button disabled={busy}>{busy ? "Creating account…" : "Create account"}</Button>
      </FieldGroup>
    </form>
  );
}

function ResetRequestForm() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    await authClient.requestPasswordReset({
      email: String(form.get("email") ?? ""),
      redirectTo: window.location.origin + "/reset-password",
    }).catch(() => null);
    setBusy(false);
    setMessage("If that account exists, a reset link has been sent.");
  }
  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="reset-email">Email</FieldLabel>
          <Input id="reset-email" name="email" type="email" autoComplete="username" required />
        </Field>
        {message && <p role="status">{message}</p>}
        <Button disabled={busy}>{busy ? "Requesting…" : "Send reset link"}</Button>
      </FieldGroup>
    </form>
  );
}

function ResendVerificationForm() {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const form = new FormData(event.currentTarget);
    await authClient.sendVerificationEmail({
      email: String(form.get("email") ?? ""),
      callbackURL: window.location.origin,
    }).catch(() => null);
    setBusy(false);
    setMessage("If that account needs verification, a new link has been sent.");
  }
  return (
    <form onSubmit={submit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="verify-email">Email</FieldLabel>
          <Input id="verify-email" name="email" type="email" autoComplete="username" required />
        </Field>
        {message && <p role="status">{message}</p>}
        <Button disabled={busy}>{busy ? "Requesting…" : "Send verification link"}</Button>
      </FieldGroup>
    </form>
  );
}

export function Login({ publicSignup = false }: { publicSignup?: boolean }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"sign-in" | "sign-up" | "reset" | "verify">("sign-in");
  const opener = useRef<HTMLButtonElement>(null);
  const signIn = (event: React.MouseEvent<HTMLButtonElement>) => {
    opener.current = event.currentTarget;
    setView("sign-in");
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
            <DialogTitle className="mt-4">
              {view === "sign-up" ? "Create your workspace" : view === "reset" ? "Reset password" : view === "verify" ? "Verify email" : "Welcome back"}
            </DialogTitle>
            <DialogDescription>
              {view === "sign-up" ? "Verify your email before signing in." : view === "reset" ? "We will email a single-use reset link." : view === "verify" ? "We will email a new verification link." : "Sign in to your Postdock workspace."}
            </DialogDescription>
          </DialogHeader>
          {view === "sign-in" ? <SignInForm /> : view === "sign-up" ? <SignUpForm /> : view === "reset" ? <ResetRequestForm /> : <ResendVerificationForm />}
          <div className="flex flex-wrap gap-4 text-sm">
            {view !== "sign-in" && <button type="button" className="underline" onClick={() => setView("sign-in")}>Sign in</button>}
            {publicSignup && view !== "sign-up" && <button type="button" className="underline" onClick={() => setView("sign-up")}>Create account</button>}
            {view !== "reset" && <button type="button" className="underline" onClick={() => setView("reset")}>Forgot password?</button>}
            {view !== "verify" && <button type="button" className="underline" onClick={() => setView("verify")}>Resend verification</button>}
          </div>
          <PolicyLinks />
        </DialogContent>
      </Dialog>
    </div>
  );
}
