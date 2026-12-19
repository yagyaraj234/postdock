"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { authClient, authError } from "@/lib/auth-client";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function ProfileSettings({ name, email, editable }: { name: string; email: string; editable: boolean }) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(name);
  const [savedName, setSavedName] = useState(name);
  const [saving, setSaving] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const busy = saving || changingPassword;

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = displayName.trim();
    if (!editable || busy || !nextName) return;
    setSaving(true);
    setProfileError("");
    try {
      const error = authError(await authClient.updateUser({ name: nextName }));
      if (error) return setProfileError(error);
      setDisplayName(nextName);
      setSavedName(nextName);
      toast.success("Profile updated");
      router.refresh();
    } catch {
      setProfileError("Could not update your profile. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const newPassword = String(data.get("newPassword"));
    setPasswordError("");
    if (newPassword !== data.get("confirmation")) return setPasswordError("The passwords do not match.");
    setChangingPassword(true);
    try {
      const error = authError(await authClient.changePassword({
        currentPassword: String(data.get("currentPassword")),
        newPassword,
        revokeOtherSessions: true,
      }));
      if (error) return setPasswordError(error);
      form.reset();
      toast.success("Password updated");
      router.refresh();
    } catch {
      setPasswordError("Could not change your password. Try again.");
    } finally {
      setChangingPassword(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <section className="space-y-5 rounded-xl border p-5 sm:p-6" aria-labelledby="profile-heading">
        <div className="flex items-center gap-4">
          <Avatar className="size-14"><AvatarFallback className="text-lg">{(savedName || email || "?")[0].toUpperCase()}</AvatarFallback></Avatar>
          <div className="min-w-0">
            <h2 id="profile-heading" className="text-lg font-semibold">Your profile</h2>
            <p className="truncate text-sm text-muted-foreground">{email}</p>
          </div>
        </div>
        <form onSubmit={saveProfile}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="profile-name">Display name</FieldLabel>
              <Input id="profile-name" autoComplete="name" value={displayName} onChange={event => setDisplayName(event.target.value)} maxLength={80} required disabled={!editable || busy} />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-email">Email address</FieldLabel>
              <Input id="profile-email" type="email" value={email} readOnly />
            </Field>
            {!editable && <p className="text-sm text-muted-foreground">Legacy owner credentials are managed in the server configuration.</p>}
            {profileError && <p role="alert" className="text-sm text-destructive">{profileError}</p>}
            {editable && <Button className="self-start" disabled={busy || !displayName.trim() || displayName.trim() === savedName}>{saving ? "Saving…" : "Save changes"}</Button>}
          </FieldGroup>
        </form>
      </section>
      {editable && <section className="space-y-5 rounded-xl border p-5 sm:p-6" aria-labelledby="password-heading">
        <div>
          <h2 id="password-heading" className="text-lg font-semibold">Password</h2>
          <p className="text-sm text-muted-foreground">Changing your password signs out your other sessions.</p>
        </div>
        <form onSubmit={changePassword}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="current-password">Current password</FieldLabel>
              <Input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={256} disabled={busy} />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-password">New password</FieldLabel>
              <Input id="new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={256} disabled={busy} />
            </Field>
            <Field>
              <FieldLabel htmlFor="confirm-password">Confirm new password</FieldLabel>
              <Input id="confirm-password" name="confirmation" type="password" autoComplete="new-password" required minLength={12} maxLength={256} disabled={busy} />
            </Field>
            {passwordError && <p role="alert" className="text-sm text-destructive">{passwordError}</p>}
            <Button className="self-start" disabled={busy}>{changingPassword ? "Updating…" : "Change password"}</Button>
          </FieldGroup>
        </form>
      </section>}
    </div>
  );
}
