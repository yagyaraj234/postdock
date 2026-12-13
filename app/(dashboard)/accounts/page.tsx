"use client";

import { Accounts } from "../../collections";
import { useDashboard } from "../../workspace";

export default function AccountsPage() {
  const { accounts, addAccount, setRemoval } = useDashboard();
  return accounts && <Accounts accounts={accounts} connect={addAccount} remove={setRemoval} />;
}
