import { Suspense } from "react";
import { cookies } from "next/headers";
import { DashboardLoading } from "../dashboard-loading";
import { listAccounts, listWorkspaceAccounts } from "../../lib/accounts";
import { listRules, listWorkspaceRules } from "../../lib/service";
import { currentWorkspace, type WorkspaceContext } from "../../lib/workspace";
import { publicSignupEnabled } from "../../lib/public-signup";
import { Dashboard } from "../workspace";
import { Login } from "../login";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const workspace = await currentWorkspace();
  if (!workspace) return <Login publicSignup={publicSignupEnabled()} />;
  // The sidebar writes this cookie when toggled; reading it here stops a collapsed sidebar re-expanding on reload.
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  const email = workspace.email ?? process.env.OWNER_EMAIL!;
  return (
    <Suspense fallback={<DashboardLoading email={email} sidebarOpen={sidebarOpen} />}>
      <Workspace workspace={workspace} sidebarOpen={sidebarOpen}>{children}</Workspace>
    </Suspense>
  );
}

async function Workspace({ children, sidebarOpen, workspace }: { children: React.ReactNode; sidebarOpen: boolean; workspace: WorkspaceContext }) {
  const legacy = workspace.mode === "legacy";
  const [accounts, rules] = await Promise.allSettled([
    legacy ? listAccounts() : listWorkspaceAccounts(workspace),
    legacy ? listRules() : listWorkspaceRules(workspace),
  ]);
  return (
    <Dashboard
      accounts={accounts.status === "fulfilled" ? accounts.value : undefined}
      readAt={Date.now()}
      rules={rules.status === "fulfilled" ? rules.value : undefined}
      base={process.env.APP_URL!}
      email={workspace.email ?? process.env.OWNER_EMAIL!}
      displayName={workspace.displayName}
      sidebarOpen={sidebarOpen}
    >
      {children}
    </Dashboard>
  );
}
