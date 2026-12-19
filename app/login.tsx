"use client";

import { useActionState, useState, useRef } from "react";
import { ArrowRight } from "lucide-react";
import { signIn } from "./actions";
import { authClient, authError } from "../lib/auth-client";
import {
  PUBLIC_SIGNUP_PRIVACY_VERSION,
  PUBLIC_SIGNUP_TERMS_VERSION,
} from "../lib/public-signup";
import { PolicyLinks } from "./policy-links";
import { Brand } from "./art";
import { Landing } from "./landing";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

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
    <>
      <Landing onStart={signIn} />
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
    </>
  );
}
