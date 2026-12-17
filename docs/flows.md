# Instagram flow storage and rollback

Migration 0025 adds separate drafts, published versions, conversation runs and event claims. It adds nullable run and step references to posts. Existing direct rules, request keys, comments and delivery history remain in place. Apply it before starting the new build. The test database reset also clears all four new tables.

Only owner sessions and MCP reply managers for the selected profile can manage drafts. Save through `manage_flow` with a name, accountId, draft and fresh requestId. Reuse that UUID only for identical retries. List the account to review its current draft and active version. Use the returned id and revision for every edit, publication, pause or resume. Editing keeps the published version intact. Publishing a paused offer replaces its version for future starts and leaves it paused. Resume accepts new events only.

Match a new event with `publishedFlows(accountId, tx, occurredAt)` in the transaction that claims it and creates the run. Use the original event time. The share lock serializes starts with a pause. Continue a run with its original account and version ID, regardless of the latest draft or pause state. Keep participant identity and event payloads private.

## Rollback

1. Stop new scheduling and pause flows. Let pending posts with flow attachments finish or remove their attachments. Keep the current worker running until existing conversations finish, expire or are explicitly cancelled.
2. Reconcile outstanding and uncertain sends with the provider. Never retry an uncertain send automatically. Confirm no scheduled, preparing or sending flow actions remain.
3. Drain the process as described in the README and start the prior build. Leave the additive schema, versions, event claims and delivery records intact. Older workers cannot apply flow eligibility checks or resume conversations.
4. Verify readiness and check the original direct rules and their history. When upgrading again, review the target account and version before an explicit resume.
