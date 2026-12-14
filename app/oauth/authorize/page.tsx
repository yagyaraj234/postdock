import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { signedIn } from "../../../lib/auth";
import {
  approveMcp,
  authorizationRequest,
  consentCallback,
  oauthIssuer,
  type AuthorizationRequest,
} from "../../../lib/mcp-oauth";
import { Brand } from "../../art";
import { SignInForm } from "../../login";

async function consent(request: AuthorizationRequest, data: FormData) {
  "use server";
  if ((await headers()).get("origin") !== oauthIssuer() || !(await signedIn())) redirect("/oauth/authorize");
  if (data.get("decision") !== "approve") redirect(consentCallback(request, { error: "access_denied" }));
  const code = await approveMcp(request, "read");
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
          <p>Codex is asking to view connected accounts, posts, Instagram media and automation rules.</p>
          <form action={consent.bind(null, request)} className="flex gap-3">
            <Button name="decision" value="approve">Approve</Button>
            <Button name="decision" value="deny" variant="outline">Deny</Button>
          </form>
        </>
      )}
    </main>
  );
}
