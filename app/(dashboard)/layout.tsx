import { signedIn } from "../../lib/auth";
import { listAccounts } from "../../lib/accounts";
import { listRules } from "../../lib/service";
import { Dashboard } from "../workspace";
import { Login } from "../login";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (!(await signedIn())) return <Login />;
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
