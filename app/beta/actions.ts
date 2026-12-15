"use server";

import { redirect } from "next/navigation";
import { betaLogin, betaLogout, betaSignup, deleteBetaDraft, saveBetaDraft } from "@/lib/beta";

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
export async function logout() {
  await betaLogout();
  redirect("/beta");
}
export async function saveDraft(expectedWorkspaceId: string, form: FormData) {
  const error = await saveBetaDraft(expectedWorkspaceId, field(form, "caption").trim());
  redirect(error ? `/beta?error=${error}` : "/beta");
}
export async function removeDraft(form: FormData) {
  const ok = await deleteBetaDraft(field(form, "draft"));
  redirect(ok ? "/beta" : "/beta?error=draft");
}
