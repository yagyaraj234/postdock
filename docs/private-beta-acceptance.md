# Private caption beta acceptance and rollback

[YAG-245](https://linear.app/yagyaraj/issue/YAG-245/verify-and-release-the-invite-only-caption-beta) · [Ownership](beta-ownership.md) · [Private code delivery](../README.md#private-invitations-and-recovery)

Release only the invite-only caption workspace. Keep the pilot off the owner host.
No public registration, social connections, uploads, publishing, replies or billing.

## Local acceptance record through migration 0023

The tested source combined `main` at `6f64be2f1a051a934649fcd3f333b4c7b5a3ee5f`,
[the owner guard](https://github.com/yagyaraj234/postdock/pull/54) at
`932b6de378f1cb469215679324cffc7b4f314825` and [the pilot stack](https://github.com/yagyaraj234/postdock/pull/56)
at `beadb947b8ce2672591d7ed5ddd675c384c0d7e6`. This includes #48, #52, #53 and #55.

The isolated local commit was `051d3c43ae4a0a0b602565ff47ab87dea0c049e8`.
Its Git tree was `594c47f00c99ca6b04afadc715b4907bb3e8fcfb`.
No integration branch was pushed. To reproduce the source, start in a fresh
disposable checkout at the pilot stack revision above with all three commits
available. Apply the changes from their common base and compare the tree.

```sh
set -eu
base=4dacf08c490f9a318014747e4c4950946bd16ead
git diff --binary "$base" 6f64be2f1a051a934649fcd3f333b4c7b5a3ee5f | git apply --index
git diff --binary "$base" 932b6de378f1cb469215679324cffc7b4f314825 | git apply --index
test "$(git write-tree)" = 594c47f00c99ca6b04afadc715b4907bb3e8fcfb
```

Commit the verified files locally before checking the clean revision. A
different local commit ID with the same tree has the same tracked files.
The release candidate still needs its own clean revision check after integration.

## What to verify

Review the independent [owner deploy guard](https://github.com/yagyaraj234/postdock/pull/54)
before any owner release. Keep owner Instagram configuration in the owner's
secret store. Older deployment scripts copy local settings. Never run an owner
deployment command from the pilot.

Build the reviewed revision in a fresh checkout without local environment
files. Record the full Git commit and tree and require an empty status. If the
base or any dependency changes, repeat the checks on the new combined tree.

Use **three disposable loopback databases** without URL parameters for the
application and upgrade checks. Use a fresh fourth database for the restore.
`TEST_DATABASE_URL` must point to `postdock_test` and
`PILOT_TEST_DATABASE_URL` to `postdock_pilot_test`. Use a fresh
`postdock_upgrade_test` for `UPGRADE_TEST_DATABASE_URL` and install `jq`
for the staged upgrade check. Set `CHROME_PATH` to the
browser executable. The main tests **erase data** in `postdock_test`. Run
these checks sequentially. Ports 3487 and 3491 must be free.

```sh
set -eu
git rev-parse HEAD HEAD^{tree}
changes=$(git status --porcelain)
test -z "$changes"
: "${TEST_DATABASE_URL:?}" "${PILOT_TEST_DATABASE_URL:?}" "${CHROME_PATH:?}"
npm ci --include=dev
npm run typecheck
NEXT_TELEMETRY_DISABLED=1 npm run build
```

Before migrating, check the database names and server addresses independently
in the test cluster. Use only the disposable database credentials.

```sh
DIRECT_URL="$TEST_DATABASE_URL" npm run db:migrate
DIRECT_URL="$PILOT_TEST_DATABASE_URL" npm run db:migrate
node --import tsx --test tests/*.test.ts
node --test --test-name-pattern='Codex approves|MCP retries|landing sections|existing sessions and appearance|upload requires an owner|Automations combines account|MCP discovery|expired browser session|HTTPS configuration|Codex rotates|invited beta|beta operator|beta route' tests/e2e/postdock.test.mjs
node tests/pilot.mjs
node --test --test-name-pattern='landing sections|MCP discovery|beta route' tests/e2e/postdock.test.mjs
```

1. Rehearse the upgrade on a fresh disposable loopback database. Verify
   its name and address before connecting. Drizzle applies every pending
   entry, so use `jq` to limit a **copy** of the
   migration journal in a temporary directory. Run from the repository root
   after installing dependencies.

   ```sh
   set -eu
   : "${UPGRADE_TEST_DATABASE_URL:?}"
   scratch=$(mktemp -d)
   cp -R drizzle package.json drizzle.config.ts "$scratch/"
   ln -s "$PWD/node_modules" "$scratch/node_modules"
   migrate_through() {
     jq --argjson last "$1" '.entries |= map(select(.idx <= $last))' \
       drizzle/meta/_journal.json > "$scratch/drizzle/meta/_journal.json"
     (cd "$scratch" && DIRECT_URL="$UPGRADE_TEST_DATABASE_URL" npm run db:migrate)
   }
   migrate_through 20
   # Insert a synthetic owner account before continuing.
   migrate_through 21
   # Insert a test workspace, member and caption draft before continuing.
   migrate_through 22
   migrate_through 22
   # Expect 23 rows in drizzle.__drizzle_migrations.
   migrate_through 23
   migrate_through 23
   # Expect 24 rows and the beta_sessions_user_id_index index.
   npm run db:generate
   git status --porcelain
   ```

   Run each stage separately. On each repeat the migrator should do nothing.
   Check that the original account, workspace, member and draft remain
   unchanged, then confirm the checkout is clean.
2. Check the owner sign-in, queue, uploads and MCP independently. Verify
   `/beta` returns 404 without its secret. In the ordinary beta fixture,
   check two creators, expired and revoked codes, device sign-out after reset,
   private draft persistence and stale forms after account changes.
3. In the separate pilot, require live and ready to return 204 and the owner,
   media, MCP and scheduler routes to return 404. The pilot test retains
   two synthetic workspaces and captions. Compare the owner checks before
   and after. The local provider fixture simulates integrations.
4. Dump the pilot to protected storage. Restore to a **new empty** isolated
   database without a web process or jobs. Use `pg_dump --format=custom`
   and `pg_restore --exit-on-error --no-owner --no-privileges` with separate,
   verified database targets. Compare migration history, membership IDs,
   draft IDs, workspace links and captions against the source. Compare in
   the test environment. Keep captions, account data and secrets out of logs.

## Rollback without losing drafts

1. Stop pilot traffic and the pilot process. Record the revision and last
   accepted write. Take a fresh protected backup before changing anything.
   If the app is healthy enough to read, record counts for each workspace.
2. Keep the current database, including the tables and index from 0021–0023. These
   migrations are additive. Never drop or truncate beta tables to roll back
   the application. Leave the owner service and its credentials untouched.
3. Roll back only to a known pilot-compatible build that enforces the same
   isolation and code revocation. A pre-pilot build could start owner jobs
   or accept superseded invitations. If no compatible build exists, keep
   the pilot offline with its data intact until a corrected build is ready.
4. If data recovery is necessary, restore a copy in isolation. Reconcile
   drafts created or changed after the backup before any cutover. Review
   intervening password changes and revocations. Invalidate restored sessions
   and pending codes, rotate the pilot secret and verify affected creators
   before reissuing access. Retain the original database until reconciliation
   and a second restore check are complete.
5. Before reopening traffic, require HTTP 204 from `/api/live` and
   `/api/ready` on the pilot. Require HTTP 404 from `/api/scheduler`, `/`,
   `/api/media` and `/mcp`. Recheck two creators and the separate owner service.

## Public release gates

The operator must choose an isolated host and HTTPS origin, dedicated database
roles, an independent secret store and a verified private delivery channel.
Run no owner jobs or shared media mounts. Verify the deployed revision, a
protected restore rehearsal, public DNS and TLS for each health endpoint,
and ordinary owner behavior before and after the rollout. Local browser
results alone cannot clear these gates.
