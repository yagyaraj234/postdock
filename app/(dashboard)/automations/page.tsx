"use client";

import { FlowLibrary } from "../../flow-library";
import { Automations } from "../../collections";
import { useDashboard } from "../../workspace";

export default function AutomationsPage() {
  const { accounts, rules, automate, addAccount, setRemoval } = useDashboard();
  const profiles = accounts?.filter((account) => account.channel === "instagram");
  return (
    <>
      {!!profiles?.length && <FlowLibrary accounts={profiles} />}
      {rules && (
        <Automations
          accounts={accounts ?? []}
          rules={rules}
          edit={accounts && automate}
          connect={accounts && (() => addAccount("instagram"))}
          remove={setRemoval}
        />
      )}
    </>
  );
}
