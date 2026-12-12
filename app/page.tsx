import { signedIn } from "../lib/auth";
import { listAccounts } from "../lib/accounts";
import { listRules } from "../lib/service";
import { posts } from "../lib/schema";
import { db } from "../lib/db";
import { desc } from "drizzle-orm";
import { Dashboard } from "./workspace";
import { Login } from "./login";
export default async function Page() {
  if (!(await signedIn())) return <Login />;
  const [accounts, queue, rules] = await Promise.all([
    listAccounts(),
    db.select().from(posts).orderBy(desc(posts.updatedAt)),
    listRules(),
  ]);
  return (
    <Dashboard
      accounts={accounts}
      posts={queue}
      rules={rules}
      base={process.env.APP_URL!}
      email={process.env.OWNER_EMAIL!}
    />
  );
}
