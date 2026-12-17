"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { StoredFlow } from "../lib/flow-store";
import type { Account } from "../lib/schema";
import { AccountOption } from "./collections";
import { manageFlow } from "./flow-actions";
import { FlowEditor } from "./flow-editor";

export function FlowLauncher({ accounts }: { accounts: Account[] }) {
  const [id, setId] = useState(accounts[0].id);
  const account = accounts.find((a) => a.id === id) ?? accounts[0];
  const [items, setItems] = useState<StoredFlow[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<StoredFlow | "new" | "direct">();

  useEffect(() => {
    let cancelled = false;
    setError("");
    manageFlow({ action: "list", accountId: account.id }).then(result => {
      if (cancelled) return;
      if ("error" in result) setError(result.error);
      else setItems(result.flows);
    }).catch(() => { if (!cancelled) setError("Could not load flows. Reload to retry."); });
    return () => { cancelled = true; };
  }, [account.id]);

  return (
    <section className="tools">
      <h2 className="font-medium">Conversation flows</h2>
      <Select value={account.id} onValueChange={setId}>
        <SelectTrigger aria-label="Flow profile"><SelectValue /></SelectTrigger>
        <SelectContent>{accounts.map(a => <AccountOption key={a.id} account={a} />)}</SelectContent>
      </Select>
      <Button onClick={() => setEditing("new")}>New flow</Button>
      <Button variant="outline" onClick={() => setEditing("direct")}>New direct flow</Button>
      {error && <p role="alert">{error}</p>}
      {items.filter(item => item.accountId === account.id && !item.archivedAt).map(item => (
        <Button key={item.id} variant="outline" onClick={() => setEditing(item)}>Edit {item.name}</Button>
      ))}
      {editing && <FlowEditor account={account} initial={typeof editing === "string" ? undefined : editing}
        preset={editing === "direct" ? "direct" : "conversation"} onClose={() => setEditing(undefined)}
        onSaved={saved => setItems(current => [saved, ...current.filter(item => item.id !== saved.id)])} />}
    </section>
  );
}
