import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { FlowNode } from "@/lib/flow";

type Message = Extract<FlowNode, { type: "message" }>;

type Asset = Exclude<NonNullable<Message["rich"]>, { type: "cards" }>;
const labels = { image: "Image", video: "Video", audio: "Audio", pdf: "PDF" };

export function RichMessage({ accountId, node, patch }: {
  accountId: string; node: Message; patch: (changes: Partial<Message>) => void;
}) {
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<Asset[]>([]);
  const latest = useRef<typeof patch | null>(patch);
  const url = "/api/flow-media?accountId=" + accountId;
  useLayoutEffect(() => {
    latest.current = patch;
    return () => { latest.current = null; };
  }, [patch]);

  async function browse() {
    try {
      const response = await fetch(url);
      if (!response.ok) return setStatus("Cannot load private uploads.");
      const assets = await response.json();
      setItems(assets);
      setStatus(assets.length ? "" : "No current uploads for this profile.");
    } catch {
      setStatus("Cannot load private uploads.");
    }
  }

  async function upload(file: File) {
    setStatus("Uploading…");
    try {
      const response = await fetch(url, { method: "POST", body: file });
      if (!response.ok) return setStatus(await response.text());
      const rich = await response.json();
      latest.current?.({ rich });
      setItems([]);
      setStatus(node.id + " · Uploaded");
    } catch {
      setStatus("Upload failed. Try again.");
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <Select disabled={status === "Uploading…"} value={node.rich?.type ?? "text"} onValueChange={v => {
        patch({ rich: v === "cards" ? { type: "cards" } : undefined });
        setStatus("");
      }}>
        <SelectTrigger aria-label={node.id + " format"}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="text">Text</SelectItem>
          <SelectItem value="cards">Cards</SelectItem>
          {node.rich && node.rich.type !== "cards" && <SelectItem value={node.rich.type}>{labels[node.rich.type]}</SelectItem>}
        </SelectContent>
      </Select>
      <label>Private upload
        <Input type="file" aria-label={node.id + " upload"} accept="image/png,image/jpeg,application/pdf,audio/wav,video/mp4"
          disabled={status === "Uploading…"} onChange={e => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = "";
          }} />
      </label>
      <Button type="button" size="sm" variant="outline" aria-label={"Reuse " + node.id + " upload"}
        onClick={browse} disabled={status === "Uploading…"}>Reuse a private upload</Button>
      {!!items.length && <Select value="" onValueChange={id => {
        patch({ rich: items.find(item => item.assetId === id) });
        setItems([]);
      }}>
        <SelectTrigger aria-label={node.id + " library"}><SelectValue placeholder="Choose an upload" /></SelectTrigger>
        <SelectContent>
          {items.map(item => <SelectItem key={item.assetId} value={item.assetId!}>
            {labels[item.type]} · {new Date(Number(item.assetId!.slice(0, 13))).toLocaleString()} · {item.assetId!.slice(14, 20)}
          </SelectItem>)}
        </SelectContent>
      </Select>}
      {status && <small role="status">{status}</small>}
      <small>Rich delivery is simulated only. Use one link per card. Private JPEG, PNG, WAV, MP4 and PDF uploads expire in 30 days. Maximum 8 MiB. Choose Text to send only the reviewed text and links.</small>
    </div>
  );
}
