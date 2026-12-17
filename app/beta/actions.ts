"use server";

import { redirect } from "next/navigation";
import { betaLogin, betaLogout, betaReset, betaSignup, deleteBetaDraft, saveBetaDraft } from "@/lib/beta";

function field(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}
export async function signup(form: FormData) {
  const ok = await betaSignup(field(form, "email"), field(form, "password"), field(form, "workspace").trim(), field(form, "code").trim());
  redirect(ok ? "/beta" : "/beta?error=signup");
}
export async function login(form: FormData) {
  const ok = await betaLogin(field(form, "email"), field(form, "password"));
  redirect(ok ? "/beta" : "/beta?error=login");
}
export async function resetPassword(form: FormData) {
  const ok = await betaReset(field(form, "email"), field(form, "password"), field(form, "code").trim());
  redirect(ok ? "/beta?reset=done" : "/beta?error=reset");
}
export async function logout(expectedWorkspaceId: string) {
  const ok = await betaLogout(expectedWorkspaceId);
  redirect(ok ? "/beta" : "/beta?error=logout");
}
export async function saveDraft(expectedWorkspaceId: string, form: FormData) {
  // Multipart form submissions encode each textarea newline as CRLF.
  const caption = field(form, "caption").replace(/\r\n?/g, "\n").trim();
  const error = await saveBetaDraft(expectedWorkspaceId, caption);
  redirect(error ? `/beta?error=${error}` : "/beta");
}
export async function removeDraft(form: FormData) {
  const ok = await deleteBetaDraft(field(form, "draft"));
  redirect(ok ? "/beta" : "/beta?error=draft");
}
