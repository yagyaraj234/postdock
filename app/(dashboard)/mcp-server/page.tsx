import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { signedIn } from "@/lib/auth";
import { listMcpGrants, oauthIssuer, revokeMcpGrant } from "@/lib/mcp-oauth";
import { AgentSetup } from "../../agent-setup";

async function revokeGrant(id: string) {
  "use server";
  if ((await headers()).get("origin") !== oauthIssuer() || !(await signedIn())) return;
  await revokeMcpGrant(z.uuid().parse(id));
  revalidatePath("/mcp-server");
}

export default async function McpServerPage() {
  if (!(await signedIn())) return null;
  const grants = await listMcpGrants();
  return (
    <>
      <AgentSetup base={oauthIssuer()} />
      <section className="mcp" aria-labelledby="codex-access">
        <h2 id="codex-access">Codex access</h2>
        {grants.length === 0 ? (
          <p>No active Codex grants.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {grants.map(({ id, scope, createdAt }) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="m-0 font-medium">{{
                    read: "View only",
                    schedule: "View and schedule",
                    schedule_and_manage_social: "Schedule and manage social engagement",
                    schedule_with_replies: "Schedule with comment replies",
                    schedule_and_manage_replies: "Schedule and manage comment replies",
                  }[scope]}</p>
                  <p className="m-0">
                    Approved <time dateTime={createdAt.toISOString()}>{createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</time>
                  </p>
                </div>
                <form action={revokeGrant.bind(null, id)}>
                  <Button variant="outline">Revoke Codex access</Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
