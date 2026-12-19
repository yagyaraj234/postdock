"use client";

import { useState } from "react";
import { authClient, authError } from "../lib/auth-client";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function ResetPasswordForm({ token, initialError }: { token: string; initialError: string }) {
  const [error, setError] = useState(initialError || (token ? "" : "This reset link is invalid or expired. Request a new one."));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("confirmation") ?? ""))
      return setError("The passwords do not match.");
    setBusy(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      const error = authError(result);
      if (error) return setError(error || "This reset link is invalid or expired.");
      setMessage("Password updated. You can now sign in with the new password.");
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-6" onSubmit={submit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="new-password">New password</FieldLabel>
          <Input id="new-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
        </Field>
        <Field>
          <FieldLabel htmlFor="confirm-password">Confirm password</FieldLabel>
          <Input id="confirm-password" name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={256} required />
        </Field>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        <Button disabled={busy || !token}>{busy ? "Updating…" : "Update password"}</Button>
        <a className="text-sm underline" href="/">Return to sign in</a>
      </FieldGroup>
    </form>
  );
}
