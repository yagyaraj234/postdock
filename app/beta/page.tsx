import { notFound } from "next/navigation";
import { betaSecret } from "@/lib/beta-credentials";
import { betaPlanner, draftLimit } from "@/lib/beta";
import { login, logout, removeDraft, saveDraft, signup } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Postdock private beta" };

const errors: Record<string, string> = {
  signup: "Could not create a workspace. Check the invite or sign in if you already joined.",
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

export default async function BetaPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!betaSecret()) notFound();
  const error = (await searchParams).error;
  const message = typeof error === "string" && Object.hasOwn(errors, error) ? errors[error] : undefined;
  const planner = await betaPlanner();
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-5 py-10">
      <header className="grid gap-2">
        <p className="text-sm">Postdock private beta</p>
        <h1 className="text-3xl font-semibold">{planner?.name ?? "Your own Postdock workspace"}</h1>
        <p>Save private caption drafts. Social connections and publishing aren’t available in this beta yet.</p>
      </header>
      {message && <p role="alert">{message}</p>}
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
          <label className={label}>Invite code<input name="code" autoComplete="off" className={input} maxLength={78} required /></label>
          <label className={label}>New password<input name="password" type="password" autoComplete="new-password" className={input} minLength={12} maxLength={256} required /></label>
          <button className={button}>Create workspace</button>
        </form>
        <form action={login} className={panel}>
          <h2 className="text-xl font-semibold">Sign in</h2>
          <label className={label}>Email<input name="email" type="email" autoComplete="username" className={input} maxLength={254} required /></label>
          <label className={label}>Password<input name="password" type="password" autoComplete="current-password" className={input} minLength={12} maxLength={256} required /></label>
          <button className={button}>Sign in</button>
        </form>
      </div>}
    </main>
  );
}
