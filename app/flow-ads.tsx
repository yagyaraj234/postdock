import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { adDisclosure, type Flow } from "../lib/flow";
import { manageFlow } from "./flow-actions";

type Scope = Extract<Flow["scope"], { type: "ad" }>;

export function AdTarget({ flow, scope, update }: {
  flow: Flow; scope: Scope; update: (flow: Flow) => void;
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof manageFlow>>>();
  useEffect(() => {
    let current = true;
    manageFlow({ accountId: flow.accountId, action: "ads" }).then(
      data => { if (current) setResult(data); },
      () => { if (current) setResult({ error: "Could not load ads. Try again." }); },
    );
    return () => { current = false; };
  }, [flow.accountId]);
  if (!result) return <small role="status">Checking simulated ad ownership…</small>;
  if ("error" in result) return <small role="alert">{result.error}</small>;
  const selected = result.ads?.find(ad => ad.id === scope.adId);
  const receipts = result.conversions?.filter(row => row.adId === scope.adId && row.event === scope.event);

  function report(enabled: boolean) {
    function disclose(copy: string) {
      const text = copy.endsWith(adDisclosure) ? copy.slice(0, -adDisclosure.length).trimEnd() : copy;
      return enabled ? text + "\n" + adDisclosure : text;
    }
    update({ ...flow, scope: { ...scope, conversion: enabled ? "consented_reply" : undefined },
      nodes: flow.nodes.map(node => {
        if (node.id !== flow.entry || node.type !== "message") return node;
        return { ...node, text: disclose(node.text), alternate: node.alternate && disclose(node.alternate) };
      }),
    });
  }

  return <>
    Ad creative
    <Select value={scope.adId} onValueChange={adId => update({ ...flow, scope: { ...scope, adId } })}>
      <SelectTrigger className="w-full" aria-label="Ad creative"><SelectValue placeholder="Select an ad" /></SelectTrigger>
      <SelectContent>
        {result.ads?.map(ad => <SelectItem key={ad.id} value={ad.id}>Ad {ad.id} · Post {ad.mediaId}</SelectItem>)}
      </SelectContent>
    </Select>
    {scope.adId && !selected && <small role="alert">Choose an available ad on this profile.</small>}
    Ad event
    <Select value={scope.event} onValueChange={event => {
      if (event === "comment" || event === "referral") update({ ...flow, scope: { ...scope, event } });
    }}>
      <SelectTrigger className="w-full" aria-label="Ad event"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="comment">Ad comment</SelectItem>
        <SelectItem value="referral">Click-to-DM referral</SelectItem>
      </SelectContent>
    </Select>
    <label className="flex items-center gap-2">
      <Switch checked={!!scope.conversion} onCheckedChange={report} />
      Report consented replies
    </label>
    <small>Simulation only. Adds a disclosure to the opener. Only a YES TRACK reply counts. Clicks never prove applications.</small>
    {selected && <small>Simulated conversion receipts will be {selected.acceptsConversions ? "accepted" : "rejected"}. Attribution unavailable.</small>}
    {receipts?.map(row => <small key={row.versionId}>
      Version {row.versionId.slice(0, 8)} · {row.dispatched} dispatched · {row.accepted} accepted · {row.rejected} rejected
    </small>)}
  </>;
}
