# Instagram flow storage and rollback

Migration 0025 adds separate drafts, published versions, conversation runs and event claims. It adds nullable run and step references to posts. Existing direct rules, request keys, comments and delivery history remain in place. Apply it before starting the new build. The test database reset also clears all four new tables.

Only owner sessions and MCP reply managers for the selected profile can manage drafts. Save through `manage_flow` with a name, accountId, draft and fresh requestId. Reuse that UUID only for identical retries. List the account to review its current draft and active version. Use the returned id and revision for every edit, publication, pause or resume. Editing keeps the published version intact. Publishing a paused offer replaces its version for future starts and leaves it paused. Resume accepts new events only.

Match a new event with `publishedFlows(accountId, tx, occurredAt)` in the transaction that claims it and creates the run. Use the original event time. The share lock serializes starts with a pause. Continue a run with its original account and version ID, regardless of the latest draft or pause state. Keep participant identity and event payloads private.

## Rollback

Follow the [conversation upgrade and rollback procedure](../README.md#upgrade-and-rollback-for-conversations) before switching builds. Keep a compatible worker and signed webhook available while existing conversations drain. Preserve opt-outs, drafts, pinned versions, event claims and delivery history.

Keep direct rules paused and block new activations until both the webhook and worker enforce recorded STOP requests. Earlier builds ignore opt-outs even after the queue drains. If you cannot keep these safeguards in place, retain the compatible release and roll forward.
