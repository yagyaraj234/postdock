import type { Flow } from "./flow";

// Destinations can be pasted in message text and public replies, too.
function clearLinks(text: string) {
  return text.replace(/(?:https?:\/\/|[\p{L}\d_-]+\.[\p{L}]{2,})\S*/giu, "").trim();
}

export function copiedDraft(source: Flow, accountId: string): Flow {
  const draft = structuredClone(source);
  draft.accountId = accountId;
  draft.scope = { type: "unset" };
  if (draft.publicReplies) draft.publicReplies = draft.publicReplies.map(clearLinks);
  if (draft.recovery) draft.recovery.text = clearLinks(draft.recovery.text);
  for (const reminder of Object.values(draft.reminders ?? {})) {
    if (reminder) reminder.text = clearLinks(reminder.text);
  }
  for (const node of draft.nodes) {
    if (node.type !== "message") continue;
    if (accountId !== source.accountId && node.rich && node.rich.type !== "cards") delete node.rich.assetId;
    node.text = clearLinks(node.text);
    if (node.alternate) node.alternate = clearLinks(node.alternate);
    for (const link of node.links ?? []) {
      link.label = clearLinks(link.label);
      link.url = "";
    }
  }
  return draft;
}
