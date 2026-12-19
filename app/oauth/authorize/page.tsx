import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { signedIn } from "../../../lib/auth";
import {
  approveMcp,
  authorizationRequest,
  consentCallback,
  mcpGrantScope,
  oauthIssuer,
  type AuthorizationRequest,
} from "../../../lib/mcp-oauth";
import { Brand } from "../../art";
import { SignInForm } from "../../login";

async function consent(request: AuthorizationRequest, data: FormData) {
  "use server";
  if ((await headers()).get("origin") !== oauthIssuer() || !(await signedIn())) redirect("/oauth/authorize");
  const decision = data.get("decision");
  if (decision === "deny") redirect(consentCallback(request, { error: "access_denied" }));
  const scope = mcpGrantScope.safeParse(data.get("scope"));
  if (decision !== "approve" || !scope.success)
    redirect(consentCallback(request, { error: "invalid_request" }));
  const code = await approveMcp(request, scope.data);
  redirect(consentCallback(request, code ? { code } : { error: "invalid_request" }));
}

export default async function Authorize({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const request = authorizationRequest(await searchParams);
  const owner = await signedIn();
  return (
    <main className="mx-auto grid min-h-screen max-w-md content-center gap-5 px-6 py-10">
      <Brand />
      {!request ? (
        <>
          <h1 className="text-xl font-semibold">Invalid access request</h1>
          <p>Start a new sign-in from Codex.</p>
        </>
      ) : !owner ? (
        <>
          <h1 className="text-xl font-semibold">Sign in to Postdock</h1>
          <p>Review the Codex access request after signing in.</p>
          <SignInForm />
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Connect Codex to Postdock</h1>
          <form action={consent.bind(null, request)} className="grid gap-4">
            <fieldset className="grid gap-3" aria-describedby="access-limits">
              <legend className="mb-2 font-medium">Codex access</legend>
              <label className="flex items-start gap-3">
                <input
                  type="radio"
                  name="scope"
                  value="schedule"
                  defaultChecked
                  className="mt-1 accent-primary"
                  aria-labelledby="schedule-label"
                  aria-describedby="schedule-description"
                />
                <span>
                  <span id="schedule-label">View and schedule</span>
                  <span id="schedule-description" className="block text-sm text-muted-foreground">
                    View accounts, posts, media and automations. Create drafts and schedule, edit or cancel pending posts.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input
                  type="radio"
                  name="scope"
                  value="schedule_with_replies"
                  className="mt-1 accent-primary"
                  aria-labelledby="replies-label"
                  aria-describedby="replies-description"
                />
                <span>
                  <span id="replies-label">Schedule with comment replies</span>
                  <span id="replies-description" className="block text-sm text-muted-foreground">
                    View, schedule, edit and cancel pending posts. Attach automatic public replies or private messages to scheduled Instagram posts.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input
                  type="radio"
                  name="scope"
                  value="schedule_and_manage_replies"
                  className="mt-1 accent-primary"
                  aria-labelledby="manage-replies-label"
                  aria-describedby="manage-replies-description"
                />
                <span>
                  <span id="manage-replies-label">Schedule and manage comment replies</span>
                  <span id="manage-replies-description" className="block text-sm text-muted-foreground">
                    Schedule, edit and cancel pending posts. Manage automatic DMs and public replies on published Instagram posts.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input type="radio" name="scope" value="schedule_and_manage_social"
                  className="mt-1 accent-primary" aria-labelledby="social-label" aria-describedby="social-description" />
                <span>
                  <span id="social-label">Schedule and manage social engagement</span>
                  <span id="social-description" className="block text-sm text-muted-foreground">
                    Schedule, edit and cancel pending posts. Send public replies on YouTube, Reddit, Bluesky and X,
                    message eligible Bluesky and X comment authors, and manage supported post-specific reply rules.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3">
                <input
                  type="radio"
                  name="scope"
                  value="read"
                  className="mt-1 accent-primary"
                  aria-labelledby="read-label"
                  aria-describedby="read-description"
                />
                <span>
                  <span id="read-label">View only</span>
                  <span id="read-description" className="block text-sm text-muted-foreground">
                    View accounts, posts, media and automations.
                  </span>
                </span>
              </label>
              <p id="access-limits" className="text-sm text-muted-foreground">
                Server permission and account limits apply.
              </p>
            </fieldset>
            <div className="flex gap-3">
              <Button name="decision" value="approve">Approve</Button>
              <Button name="decision" value="deny" variant="outline">Deny</Button>
            </div>
          </form>
        </>
      )}
    </main>
  );
}
