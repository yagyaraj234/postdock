# Private beta workspace ownership

[Beta setup and verification](../README.md#draft-only-saas-beta) · [YAG-244](https://linear.app/yagyaraj/issue/YAG-244/define-tenant-boundaries-and-enforce-workspace-ownership)

Only private caption drafts belong to creators in this milestone. A workspace starts empty. Joining never attaches the owner's accounts, imports posts or copies media.

## How an operation gets its workspace

1. The server reads the opaque cookie scoped to `/beta`. It checks the beta configuration and resolves the token hash through an unexpired `beta_sessions` row, its `beta_users` membership and the referenced `beta_workspaces` row.
2. [Migration 0021](../drizzle/0021_saas_beta_workspaces.sql) requires one workspace per user and a unique user per workspace. Every draft requires a valid workspace. Deleting a workspace cascades to its drafts, user and sessions. Disabling the beta must preserve these rows.
3. [The workspace helper](../lib/beta.ts) holds shared locks on the user and session during draft changes. Sign-out locks only the current session for removal. The planner reads membership and drafts in one read-only snapshot, filtering by workspace before ordering and limiting to 50. Inserts use that workspace. Deletes require both the draft ID and the current workspace. An old form's workspace ID can veto a save or sign-out after an account switch. It cannot select the acting workspace.

## Resource boundaries

The right column describes prerequisites for later work. Those features are unavailable to beta creators.

| Resource | Private beta behavior | Before enabling creator access |
| --- | --- | --- |
| Social accounts and OAuth | Owner sign-in and owner connection routes remain separate. | Bind consent and provider identities to the authenticated workspace, including reconnects. |
| Posts and drafts | The owner's `posts` and MCP listing exclude `beta_drafts`. | Scope post IDs, revisions, account references and request IDs to a workspace. Enforce same-workspace references in the database. |
| Media | Listing and uploading require owner access. Existing public media links remain public. Captions have no attachments. | Use private workspace storage and check ownership on upload, read, attachment and cleanup. |
| Automation rules | Owner rules and rule requests stay in the owner service. | Validate the workspace of the rule, account and target post together. |
| Provider events | The existing Instagram handler belongs to the owner application. | Verify the provider signature, route the profile to a single matching connection and deduplicate within its workspace. |
| Jobs | The owner scheduler reads from `posts`. Creator saves never enqueue delivery, reply, cleanup or reconciliation work. | Persist workspace ownership on jobs and recheck the account and object under the same workspace when claiming or retrying. |
| MCP | The beta cookie grants no MCP privileges. | Require a workspace-bound grant and scope discovery, reads and writes to that grant. |

## Verification

Use the [disposable test setup](../README.md#end-to-end-tests) and a production build. Both database suites erase their test tables. Run them sequentially.

```sh
node --test --test-name-pattern='invited beta|beta route' tests/e2e/postdock.test.mjs
```

The synthetic owner creates a draft over MCP. Two creators sign up in separate browser contexts, save and read their own captions, and switch accounts with old forms open. Each context is denied access to owner media, social connection and MCP endpoints. The owner draft stays unchanged, with no new owner accounts, rules, queued posts or simulated deliveries. The tests exercise separation from existing jobs. Workspace-specific jobs remain future work.
