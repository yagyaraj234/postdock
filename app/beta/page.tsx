import { notFound } from "next/navigation";
import { betaSecret } from "@/lib/beta-credentials";
import { betaPlanner, draftLimit, hasBetaCookie } from "@/lib/beta";
import { login, logout, removeDraft, resetPassword, saveDraft, signup } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Postdock private beta" };

const errors: Record<string, string> = {
  signup: "Could not create a workspace. Check the invite or sign in if you already joined.",
  reset: "Could not reset your password. Check your email and code or request a new code.",
  login: "Could not sign in. Check your details or try again in a minute.",
  logout: "Your session changed. Check your workspace before signing out.",
  full: "Draft not saved. Another tab filled the last slot.",
  draft: "Could not change that draft.",
  workspace: "Your session changed. The draft was not saved. Check your workspace before trying again.",
};
const label = "grid gap-1.5";
const input = "rounded-md border bg-background px-3 py-2";
const button = "rounded-md bg-primary px-4 py-2 text-primary-foreground";
const panel = "grid min-w-0 gap-4 rounded-lg border p-5";

export default async function BetaPage({ searchParams }: { searchParams: Promise<{ error?: string; reset?: string }> }) {
  if (!betaSecret()) notFound();
  const { error, reset } = await searchParams;
  const message = typeof error === "string" && Object.hasOwn(errors, error) ? errors[error] : undefined;
  const planner = await betaPlanner();
  const ended = !planner && !message && await hasBetaCookie();
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-5 py-10">
      <header className="grid gap-2">
        <p className="text-sm">Postdock private beta</p>
        <h1 className="text-3xl font-semibold">{planner?.name ?? "Your own Postdock workspace"}</h1>
        <p>Save private caption drafts. Social connections and publishing aren’t available in this beta yet.</p>
      </header>
      {message && <p role="alert">{message}</p>}
      {!planner && reset === "done" && !message
        ? <p role="status">Password reset. Sign in with your new password.</p>
        : ended && <form action={logout.bind(null, "")} className="flex flex-wrap items-center gap-2">
          <p role="status">Your session ended. Sign in again to access your drafts.</p>
          <button className={input}>Dismiss</button>
        </form>}
      {planner ? <>
        <form action={logout.bind(null, planner.id)}><button className={input}>Sign out</button></form>
        {planner.drafts.length >= draftLimit ? <p>Draft limit reached. Delete a draft before saving another.</p> : <form action={saveDraft.bind(null, planner.id)} className={panel}>
          <label className={label}>Caption<textarea name="caption" className={input} maxLength={2200} required rows={4} /></label>
          <button className={button}>Save draft</button>
        </form>}
        <section className={panel}>
          <h2 className="text-xl font-semibold">Private drafts <span className="text-sm font-normal">({planner.drafts.length}/{draftLimit})</span></h2>
          {planner.drafts.length === 0 ? <p>No drafts yet.</p> :
            <ul className="grid gap-4">
              {planner.drafts.map((draft) => (
                <li key={draft.id} className="grid gap-2 border-t pt-3">
                  <p className="whitespace-pre-wrap break-words">{draft.caption}</p>
                  <form action={removeDraft}>
                    <input name="draft" type="hidden" value={draft.id} />
                    <button className={input}>Delete draft</button>
                  </form>
                </li>
              ))}
            </ul>}
        </section>
      </> : <div className="grid gap-5 sm:grid-cols-2">
        <form action={signup} className={panel}>
          <h2 className="text-xl font-semibold">Join with an invite</h2>
          <label className={label}>Invited email<input name="email" type="email" autoComplete="email" className={input} maxLength={254} required /></label>
          <label className={label}>Workspace name<input name="workspace" className={input} maxLength={80} required /></label>
          <label className={label}>Invite code<input name="code" autoComplete="off" className={input} maxLength={64} required /></label>
          <label className={label}>New password<input name="password" type="password" autoComplete="new-password" className={input} minLength={12} maxLength={256} required /></label>
          <button className={button}>Create workspace</button>
        </form>
        <form action={login} className={panel}>
          <h2 className="text-xl font-semibold">Sign in</h2>
          <label className={label}>Email<input name="email" type="email" autoComplete="username" className={input} maxLength={254} required /></label>
          <label className={label}>Password<input name="password" type="password" autoComplete="current-password" className={input} minLength={12} maxLength={256} required /></label>
          <button className={button}>Sign in</button>
        </form>
        <details className={panel + " sm:col-span-2"} open={error === "reset"}>
          <summary className="cursor-pointer font-semibold">Reset your password</summary>
          <p className="mt-3 text-sm">Contact the person who invited you using your registered email. Enter the private code they send within 15 minutes. Resetting signs you out on all devices.</p>
          <form action={resetPassword} className="mt-4 grid gap-4">
            <label className={label}>Registered email<input name="email" type="email" autoComplete="username" className={input} maxLength={254} required /></label>
            <label className={label}>Recovery code<input name="code" autoComplete="one-time-code" className={input} maxLength={64} required /></label>
            <label className={label}>Replacement password<input name="password" type="password" autoComplete="new-password" className={input} minLength={12} maxLength={256} required /></label>
            <button className={button}>Reset password</button>
          </form>
        </details>
      </div>}
    </main>
  );
}
