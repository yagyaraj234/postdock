"use server";
import { revalidatePath } from "next/cache";
import { login, logout, signedIn } from "../lib/auth";

export async function signIn(_: string, data: FormData) {
  const error = await login(String(data.get("email")), String(data.get("password")));
  if (error) return error;
  revalidatePath("/");
  return "";
}
export async function signOut() {
  await logout();
  revalidatePath("/");
}
