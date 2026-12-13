"use client";

import { Analytics } from "../../analytics";
import { useDashboard } from "../../workspace";

export default function AnalyticsPage() {
  const { accounts } = useDashboard();
  return accounts && <Analytics accounts={accounts} />;
}
