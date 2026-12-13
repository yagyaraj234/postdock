import { Suspense } from "react";
import { DashboardLoading } from "../dashboard-loading";
import { signedIn } from "../../lib/auth";
import { listAccounts } from "../../lib/accounts";
import { listRules } from "../../lib/service";
import { Dashboard } from "../workspace";
import { Login } from "../login";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (!(await signedIn())) return <Login />;
  return (
    <Suspense fallback={<DashboardLoading email={process.env.OWNER_EMAIL!} />}>
      <Workspace>{children}</Workspace>
    </Suspense>
  );
}

async function Workspace({ children }: { children: React.ReactNode }) {
  const [accounts, rules] = await Promise.allSettled([listAccounts(), listRules()]);
  return (
    <Dashboard
      accounts={accounts.status === "fulfilled" ? accounts.value : undefined}
      readAt={Date.now()}
      rules={rules.status === "fulfilled" ? rules.value : undefined}
      base={process.env.APP_URL!}
      email={process.env.OWNER_EMAIL!}
    >
      {children}
    </Dashboard>
  );
}
