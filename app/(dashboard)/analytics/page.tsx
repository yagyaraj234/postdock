"use client";

import { Analytics } from "../../analytics";
import { useDashboard } from "../../workspace";

export default function AnalyticsPage() {
  const { accounts, addAccount } = useDashboard();
  return accounts && <Analytics accounts={accounts} connect={() => addAccount("instagram")} />;
}
