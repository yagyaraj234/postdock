import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { nextNode, type Flow } from "../lib/flow";
import type { Account } from "../lib/schema";

export function FlowPublic({ flow, update, account }: {
  flow: Flow; update: (flow: Flow) => void; account: Account;
}) {
  const { recovery } = flow;
  const capabilities = account.instagramCapabilities;
  const supported = capabilities && [capabilities.rejection, capabilities.typedReplies, capabilities.consent]
    .every(status => status === "Simulated" || status === "Verified");
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-2">
        <Switch checked={!!flow.oncePerPost} onCheckedChange={oncePerPost => update({ ...flow, oncePerPost })} />
        Once per person per post
      </label>
      <label className="flex items-center gap-2">
        <Switch checked={!!flow.includeThreads} onCheckedChange={includeThreads => update({ ...flow, includeThreads })} />
        Include threaded comments
      </label>
      <label>Maximum public replies per post
        <Input type="number" min={1} placeholder="No limit" value={flow.publicCap ?? ""}
          onChange={e => update({ ...flow, publicCap: e.target.value ? Number(e.target.value) : undefined })} />
      </label>
      <small>Includes queued replies. Eligible DMs continue after the limit.</small>
      {supported && (recovery || nextNode(flow, flow.entry, "next")?.type === "wait") && <>
        <label className="flex items-center gap-2">
          <Switch checked={!!recovery} onCheckedChange={on =>
            update({ ...flow, recovery: on ? { keyword: "", text: "" } : undefined })} />
          Recover rejected DMs
        </label>
        {recovery && <>
          <small>Only after a confirmed rejection. Ask the commenter to DM this exact keyword to continue.</small>
          <label>Recovery keyword
            <Input maxLength={100} value={recovery.keyword}
              onChange={e => update({ ...flow, recovery: { ...recovery, keyword: e.target.value } })} />
          </label>
          <label>Recovery instructions
            <Textarea maxLength={1000} value={recovery.text}
              onChange={e => update({ ...flow, recovery: { ...recovery, text: e.target.value } })} />
          </label>
        </>}
      </>}
    </div>
  );
}
