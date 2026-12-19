import { Suspense } from "react";
import { cookies } from "next/headers";
import { DashboardLoading } from "../dashboard-loading";
import { signedIn } from "../../lib/auth";
import { listAccounts } from "../../lib/accounts";
import { listRules } from "../../lib/service";
import { Dashboard } from "../workspace";
import { Login } from "../login";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (!(await signedIn())) return <Login />;
  // The sidebar writes this cookie when toggled; reading it here stops a collapsed sidebar re-expanding on reload.
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  return (
    <Suspense fallback={<DashboardLoading email={process.env.OWNER_EMAIL!} sidebarOpen={sidebarOpen} />}>
      <Workspace sidebarOpen={sidebarOpen}>{children}</Workspace>
    </Suspense>
  );
}

async function Workspace({ children, sidebarOpen }: { children: React.ReactNode; sidebarOpen: boolean }) {
  const [accounts, rules] = await Promise.allSettled([listAccounts(), listRules()]);
  return (
    <Dashboard
      accounts={accounts.status === "fulfilled" ? accounts.value : undefined}
      readAt={Date.now()}
      rules={rules.status === "fulfilled" ? rules.value : undefined}
      base={process.env.APP_URL!}
      email={process.env.OWNER_EMAIL!}
      sidebarOpen={sidebarOpen}
    >
      {children}
    </Dashboard>
  );
}
