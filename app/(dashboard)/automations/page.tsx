"use client";

import { Automations } from "../../collections";
import { useDashboard } from "../../workspace";

export default function AutomationsPage() {
  const { accounts, rules, automate, addAccount, setRemoval } = useDashboard();
  return rules && (
    <Automations
      accounts={accounts ?? []}
      rules={rules}
      edit={accounts && automate}
      connect={accounts && (() => addAccount("instagram"))}
      remove={setRemoval}
    />
  );
}
