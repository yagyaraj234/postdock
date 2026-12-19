# Postdock

A social planner using Node.js, Next.js, Drizzle and Neon Postgres. Legacy single-owner mode remains available while the multi-workspace auth foundation is migrated behind disabled public signup. The dashboard and MCP share the same accounts, publishing queue and Instagram rules. No Zernio key is needed.

## Run locally

With a configured environment and migrated database, use `npm start` after a build, or `npm run dev` while developing. Open [Postdock](http://localhost:3467) and sign in with `OWNER_EMAIL` and `OWNER_PASSWORD`. Public registration is disabled by default; `PUBLIC_SIGNUP_ENABLED=0` keeps the Better Auth sign-up endpoint hidden.

Bookmark Planner at `/`, Connected accounts at `/accounts`, Automations at `/automations`, Analytics at `/analytics` and MCP setup at `/mcp-server`. Clients still connect to `/mcp`. Older `/?page=…` bookmarks redirect to the corresponding page after sign-in.

For a fresh checkout, use Node 22.13+ and run `npm ci`. Copy `.env.example` to `.env` with owner-only permissions. Set the pooled Neon URL in `DATABASE_URL` and the direct URL in `DIRECT_URL`. Use a separate random value from `openssl rand -hex 32` for each of `OWNER_PASSWORD`, `SESSION_SECRET`, `MCP_TOKEN`, `ACCOUNT_KEY` and `INSTAGRAM_VERIFY_TOKEN`. Run `npm run db:migrate`, then `npm run build` and `npm start`.

Set `APP_URL` to the exact origin without a trailing slash. HTTP is allowed only for `localhost`, `127.0.0.1` and `[::1]`. For example, use `http://localhost:3467` locally. Before accepting logins or processing deliveries, the server checks the origin, Postgres URL, owner email and secrets. Use at least 16 characters for the password and 32 each for the session secret and MCP token. The account key must be exactly 64 hexadecimal digits. Invalid settings stop startup. Builds do not need these settings.

Restart after editing the environment. Changing the owner password or session secret invalidates signed sessions. Keep a secure backup of `ACCOUNT_KEY`. Replacing it makes previously stored account tokens unreadable. Reconnect every profile if the key is lost.

Sign-in counts failed attempts in one-minute windows. Each browser gets 15 failures. A short-lived HTTP-only cookie identifies the browser by a random ID issued by the server. Postdock ignores forwarded addresses. Clearing cookies starts a new browser count, so a backstop of 60 failures across the whole account limits repeated attempts. The sign-in form shows the time left in the window. Apply additional rate limiting at the reverse proxy for public deployments.

## Workspace auth foundation — public signup disabled

Migrations `0037`–`0040` add Better Auth tables, personal workspaces, one-member memberships, acceptance fields, per-workspace credential keys, hashed per-email rate limits, and nullable `workspace_id` columns. Null columns keep the previous release compatible during a rolling migration. Only the legacy owner context may read null rows; Better Auth users require an explicit membership and exact workspace matches.

`BETTER_AUTH_SECRET` accepts an independent 32+ character secret. During migration it may remain empty, in which case Better Auth uses `SESSION_SECRET`. Set an independent value before retiring legacy owner auth. `AUTH_EMAIL_FROM` defaults to `postdock@mail.yagyaraj.com`; `AUTH_EMAIL_REPLY_TO` defaults to `OWNER_EMAIL`. Resend settings are read only when email is sent. Startup rejects `PUBLIC_SIGNUP_ENABLED=1` without `RESEND_API_KEY`. Remote deployments and public signup also require `AUTH_TRUSTED_PROXIES`. Set it to the actual reverse-proxy IPs/CIDRs; forwarded IP headers are ignored while it is empty. HTTP and server-action sign-ins share a hashed 20-per-IP/15-minute counter and a 10-per-email/15-minute counter, so the server action cannot bypass either dimension.

The foundation keeps the existing owner-cookie path only before the owner workspace has a Better Auth membership and while it is the sole workspace. Owner membership or a second workspace disables that legacy cookie everywhere and forces the migrated owner onto scoped Better Auth membership. Better Auth users receive only the scoped foundation path: workspace account lists, Instagram/Threads/LinkedIn OAuth connections, posts, and planner reads. Rule storage has scoped variants, but new-user rule activation is disabled until the Instagram webhook and automation workers are scoped. Other channels, flow automation, analytics, uploads, social engagement, and MCP remain legacy-owner-only until separately scoped. OAuth state is bound to both browser state and workspace ID. Social profile IDs remain globally unique so one profile cannot be connected by two workspaces. New social credentials use per-workspace keys; only the owner migration context can fall back to the former instance-wide credential key. Legacy MCP works only before owner membership exists and while the owner workspace is the sole workspace; owner membership or a second workspace makes it return 403 until user-scoped authorization is installed.

### Migration maintenance step

Back up the database, private media, `ACCOUNT_KEY`, and origin settings first. Keep `PUBLIC_SIGNUP_ENABLED=0`, apply the SQL migrations with the direct database URL, then run `npm run db:migrate:workspaces` in a maintenance window. This command is intentionally separate from `npm run db:migrate`: it creates the initial Better Auth owner from `OWNER_EMAIL`/`OWNER_PASSWORD`, assigns existing rows to that owner workspace, re-encrypts owner credentials, and migrates beta users/drafts without deleting beta tables. Configure the trusted proxy and live Resend delivery before running it; any beta recovery email failure now stops the command with an error instead of reporting false success. The command suppresses automatic sign-up verification, marks the owner verified, and sends beta recovery only after membership exists. Completing that emailed reset marks the beta email verified so the new password can sign in. Fix delivery and rerun the idempotent command. Beta users receive unknown random passwords and must use the emailed reset flow. Duplicate emails stop for explicit merge; the script never merges workspaces automatically. Beta captions become private Instagram text drafts with `beta:<draft-id>` request keys.

Do not run the workspace command against production without a fresh backup, a restore drill, and explicit operator approval. It sends auth email and changes ownership/encryption data. Reruns preserve beta mappings and draft request keys. Public signup must remain off during migration.

### Closed launch gates

Do not set `PUBLIC_SIGNUP_ENABLED=1` yet. Hashed Postgres counters now enforce the chosen per-email signup, login, reset-request, and verification-request thresholds, plus the shared HTTP/server-action login IP threshold, alongside Better Auth's IP limits. Reset completion and emailed-link redemption still need a token-aware abuse review. The remaining modules and background jobs need full workspace scoping, legacy MCP is fail-closed after owner membership or a second workspace appears and still needs replacement with user-scoped OAuth, account deletion/moderation/quotas need implementation, automated backups and a restore drill are required, and the Terms/Privacy pages still describe legacy single-owner mode. Instagram, Threads, and LinkedIn production approvals and Resend SPF/DKIM/DMARC setup are also required. The 90-day session cap uses Better Auth database hooks; verify every refresh path before launch.

## Deploy to production

Commit your changes, then run `npm run deploy:prod` from a clean checkout. It deploys the current commit from any branch to [Postdock](https://postdock.yagyaraj.com) on the Sydney Lightsail instance `postdock-vm`. You need OpenSSH and an AWS CLI session in the production account with the Lightsail permissions `GetInstanceAccessDetails`, `GetInstancePortStates`, `OpenInstancePublicPorts`, and `CloseInstancePublicPorts`. If your AWS session expires, run `aws login` first. The script checks your current public IPv4 address and, when needed, temporarily allows that address alone (`/32`) on TCP port 22. It removes the rule it added when the deploy exits. If the deploy machine loses power or cleanup fails, check the instance firewall and remove the temporary rule.

The command uses temporary SSH credentials and builds on the server while the current release runs. It applies migrations, stops the old scheduler, switches builds, then checks the app, database and scheduler over HTTPS. Expect a brief interruption during the switch. If startup fails, it restores the previous build. Database changes remain in place, so keep migrations compatible with the previous release.

This command deploys code only. It refuses pilot or beta settings in the shell and local production environment files before contacting AWS. The source archive excludes all `.env*` files, including nested files and `.env.example`. Older checkouts ship their own release scripts and can still overwrite Instagram settings on the host. Manage `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_CONFIG_ID` and `INSTAGRAM_VERIFY_TOKEN` directly in the root-only owner file `/etc/postdock.env`. Keep the [private creator pilot](docs/pilot.md) on a separate service.

Manage other runtime settings in `/etc/postdock.env` and set `DIRECT_URL` in `/etc/postdock-migrate.env`. Keep both files pointed at the same Neon database. Dashboard uploads stay in `/var/lib/postdock/media`. Set the R2 variables in `/etc/postdock.env` to enable direct MCP uploads for Instagram. If SSH disconnects during the build, check `sudo journalctl -u postdock-deploy` on the instance before retrying.

## Deploy on a Node host

Use one always-on Linux web service with Node 22.13+ and HTTPS. The scheduler runs inside the web process. Disable scale-to-zero and avoid running a second copy against the same database, including on your laptop.

1. Install and build with `npm ci --include=dev && npm run build`. The build needs no database or social credentials.
2. Configure the secrets above in the host’s environment. Set `APP_URL` to the public HTTPS origin without a trailing slash. When moving existing data, preserve `ACCOUNT_KEY` and the other existing secrets.
3. Run `npm run db:migrate` once against the destination database before starting the release. This step needs the dev dependencies and `DIRECT_URL`.
4. Start with `npm start`. It reads the host’s `PORT` and defaults to 3467. Probe `/api/live` for process liveness and `/api/ready` for traffic readiness. Both return 204 when healthy. Readiness checks the posts table with a two-second deadline and returns 503 on failure or during shutdown. Allow more than two seconds for the probe. Frequent readiness checks keep Neon awake.
5. Sign in and save a LinkedIn text draft. Refresh and open **Drafts** to verify persistence without sending a post. Update provider callbacks and the Instagram webhook below when changing domains.

Before replacing a release, remove it from traffic and let HTTP requests finish. Send SIGTERM or SIGINT to the Node process and give it at least 30 seconds before forcing termination. `npm start` enables manual signal handling. If starting Next directly, set `NEXT_MANUAL_SIG_HANDLE=true` in the launch command. Postdock stops taking new jobs, drains deliveries and credential refresh, then closes the HTTP listener and waits for outstanding responses. These steps share a 25-second deadline. If the deadline expires, the process exits with code 1. A forced stop can leave a delivery in Preparing or Sending. Check the platform before repeating an uncertain send.

Wait for the old process to exit before starting its replacement. Confirm readiness and verify the queue resumes. If rollback is needed, stop the new process the same way and start the previous build against a compatible schema. Keep existing delivery records to avoid replaying completed work. Before rolling back to a build that predates the `preparing` status, allow this build to finish or recover any Preparing rows.

For outage alerts, configure an external uptime monitor to check `/api/scheduler` every minute and notify you after three consecutive timeouts or non-204 responses. It returns 503 before the first successful scan, on scan errors, during shutdown, after a two-minute missed deadline or queue backlog, and for tasks running at least 15 minutes. It reads in-memory state and does not wake the database. Keep this separate from automatic restart checks. A stopped process cannot send its own alerts.

Migrations `0006` and `0007` add nullable fields for account health, post automation, attribution and follower growth. Apply them before deploying. Before rolling back to an older build, let scheduled posts with attached automations finish or move them to drafts with replies turned off. Older workers cannot create the attached rules. Keep the new columns and uploaded files during rollback.

The public page contains illustrative examples. Only the signed-in workspace reads your accounts, posts and rules.

If a dashboard read fails, a banner names the unavailable data. Other sections remain accessible, including MCP setup. Use **Retry** after the database recovers. Controls that need the missing data stay disabled until it returns.

The planner loads up to 100 posts per page. Search, filters, totals and local calendar counts include all matching posts. Use **Next** or **Previous** below the list to move between pages.

## Connect accounts

Open **Connected accounts → Add account** for each identity. Select Instagram, LinkedIn or Threads to sign in with the provider. For Telegram, enter the bot token and chat ID or @channel. Use the Disconnected status filter to find previous profiles. Reconnecting the same platform ID updates its credentials. Disconnecting removes the local credential, cancels pending deliveries and pauses that profile's rules. Reconnecting never resumes cancelled work. In the single Node process, disconnect and the start of each publish request take turns for that account. Media preparation and provider responses do not hold up disconnect. An Instagram publication already dispatched remains eligible for receipt verification and private-media cleanup. Its comment rule stays paused, even if you reconnect before the receipt arrives. Other provider requests already sent can also complete. Check the receipt and the platform before reposting. Revoke access at the provider if needed.

The dashboard and MCP return the Postdock account ID (`id`), platform destination ID (`externalId`), channel, display name, connection status, expiry and first renewal failure time (`refreshFailedAt`). For Telegram, `externalId` is the chat ID. Use it to distinguish chats that share a bot, then supply the Postdock `id` as `accountId`. Saving a draft or checking rule eligibility does not decrypt credentials. Access and refresh credentials are encrypted separately and bound to their platform and external identity.

For OAuth, set `APP_URL` to the exact HTTPS origin without a trailing slash. Register the corresponding callback below in each developer app and set its `*_APP_ID` and `*_APP_SECRET`. Sign in through that origin before connecting. For manual import, choose **Add account → Use an access token**, select the platform and choose **Import token**. The server checks credentials at startup. For YouTube, Reddit, Bluesky and X it checks every 30 seconds and before loading an active credential, renewing eligible grants within two minutes of expiry. Other renewable credentials are checked every 12 hours and renewed within seven days of expiry. A failed refresh leaves the existing credential in place for the next check. Connected accounts shows when renewal failed. The first failure for a credential makes one private Telegram alert attempt if configured. Successful renewal, reconnect or disconnect clears the warning. Expired profiles show **Reconnect required** on their enabled rules.

- [Legacy Instagram Login](https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token/) and [Threads](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api) need valid long-lived tokens. Imported tokens without an expiry are tried at the next check. Reconnect expired, revoked or short-lived tokens.
- [LinkedIn](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens) refresh works only when the OAuth app receives a refresh token. If renewal is active, Postdock rejects access-only imports and reconnects that lack a new refresh token. Reconnect through LinkedIn with a new refresh token to replace the pair. To give up renewal, disconnect first. This also cancels queued posts. Tokens are encrypted with `ACCOUNT_KEY` and removed on disconnect.
- Replace a revoked Telegram bot token manually.

| Channel | Callback path | Setup and current scope |
| --- | --- | --- |
| [Instagram Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) | `/api/connect/instagram` | Select one professional account. Configure `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments` and `instagram_manage_messages`. One photo, one video Reel, or a carousel of 2–20 slides per post. Direct MCP uploads support photo and video slides in the same carousel. |
| [LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin) | `/api/connect/linkedin` | Enable [OpenID Connect](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) and Share on LinkedIn. Use `openid profile w_member_social`. Public personal text posts. |
| [Telegram](https://core.telegram.org/bots/api) | None | Add the bot to the chat or channel with posting rights. Enter its bot token and numeric chat ID or public @channel. Text posts allow 4,096 characters. Photo and video captions allow 1,024, including drafts without a URL. |
| [Threads](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api) | `/api/connect/threads` | Request `threads_basic` and `threads_content_publish`. Text, image or video. |

### Additional channel setup and release checks

Use a dedicated test identity for each channel. Register the exact callback on the configured Postdock origin for OAuth providers. Review the app's permissions and the account selected on the consent screen before scheduling.

| Channel | Connection | Provider access and verification |
| --- | --- | --- |
| YouTube | Google web application with the YouTube Data API enabled. Register `/api/connect/youtube`. | Uploads consume project quota. Uploads from certain unaudited API projects are restricted to private viewing. Check the processed video's visibility and title in YouTube Studio. [Upload requirements](https://developers.google.com/youtube/v3/docs/videos/insert) |
| Reddit | Approved Reddit web application. Register `/api/connect/reddit` and configure a descriptive user agent. | Confirm that approval covers the intended use, especially commercial use. Check API limits, subreddit posting permissions and required flair. A submission receipt can precede moderator approval. [Reddit Data API access](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) |
| Bluesky | Connect the hosted account handle and an app password through the signed-in dashboard. | Account writes share service rate limits. Inspect the post under the intended identity and check links, mentions and attachment descriptions on the published record. [Service limits](https://docs.bsky.app/docs/advanced-guides/rate-limits) |
| X | Configure a user-authorized developer application and register `/api/connect/x`. | X charges per endpoint using credits. Check the developer console's current rates, balance and spending limit before testing reads or writes. [Pricing and credits](https://docs.x.com/x-api/getting-started/pricing) |

| Postdock capability | YouTube | Reddit | Bluesky | X |
| --- | --- | --- | --- | --- |
| Publishing | Video | Text or link submission | Text, image or image carousel | Text, image, video or carousel |
| Post metrics, comment lookup and public replies | Yes | Yes | Yes | Yes |
| Direct message to an eligible participant | Unavailable | Unavailable | Requires messaging permission | Requires messaging permission and credits |
| Exact keyword public reply rule | Opt in | Opt in | Opt in | Unavailable |

Availability also depends on provider permissions, account eligibility and current quota. A connected identity alone does not verify an operation.

A published YouTube, Reddit or Bluesky post can have one explicitly enabled public reply rule. A fresh comment must equal the keyword after trimming whitespace and ignoring case. Postdock checks approximately every five minutes and continues one authenticated page per poll until it reaches the end. It saves the next cursor after processing each page and resumes from that cursor after restart. Provider retention and moderation can affect which events remain available. Rules skip comments whose timestamp or author cannot be verified. Changing a rule starts a fresh observation window. Each matching comment is claimed before dispatch; an interrupted reply may require manual inspection on the provider. X automated public replies are unavailable in Postdock.

For live acceptance, save a private draft, reload it, verify the destination and schedule it with an explicit timezone offset. Record the confirmed provider receipt, permalink and observed visibility. Test each exposed engagement operation separately with the dedicated account. Record unavailable operations, access denials and quota errors separately from successful reads returning zero. Simulated receipts cover regression testing only.

Provider app roles and approvals can limit which profiles authorize. The app has no per-platform account cap. Each delivery targets one profile. Use a publicly fetchable HTTPS media URL that stays valid until publishing completes. Files are fetched by the provider. Switching formats keeps the edited media URL while the composer is open. Saving as text clears it.

### Instagram login setup

In Meta's **API setup with Unified login**, select an Instagram-compatible configuration with a non-expiring system-user token. Register the exact callback, for example `https://postdock.yagyaraj.com/api/connect/instagram`. Set `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` to the Meta app credentials and `INSTAGRAM_CONFIG_ID` to the configuration ID in the generated login URL. Apply migration `0009` and restart Postdock. Choose one profile per connection. In development mode, use a profile with an accepted tester invitation or another eligible app role.

With a configuration ID set, new Instagram connections and imports use system-user tokens. Postdock skips legacy refresh for these tokens. Reconnect if access expires or is revoked. Existing profiles keep their original API until reconnected.

For older apps that support Instagram Login, leave `INSTAGRAM_CONFIG_ID` empty and use the Instagram app credentials. That flow requests `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments` and `instagram_business_manage_messages`.

## Upload and schedule

Choose **New post** and an image or video format to upload JPEG, PNG, MP4 or MOV files up to 100 MiB each. **Media library** reuses prior uploads. Postdock checks the file signature and size. Providers still decide which encodings, dimensions and durations they accept. Loopback HTTP uploads work for previews and drafts. Delivery requires a public HTTPS origin.

For an Instagram **Reel**, choose **Upload cover**, select a JPEG from the cover media library, or enter a public HTTPS JPEG URL. Use a JPEG up to 8 MB. **Remove cover** restores the default video thumbnail. Bulk scheduling accepts cover URLs.

In the Instagram dashboard, choose **Carousel** and put 2–20 JPEG images in slide order. Upload them or use public HTTPS image URLs. Turn on **Label as AI-generated** to request Instagram’s AI info label. Apply migrations `0012` through `0015` before starting this build. Before rolling back to an older build, cancel any pending carousels and AI-labeled posts to avoid incorrect delivery.

Set `MEDIA_DIR` to a private, persistent writable volume outside `public`. It defaults to `.postdock-media` under the working directory. Allow uploads through your proxy, monitor disk space and back up the directory alongside the database. Anyone with an exact file URL can read that file without signing in. Keep media paths out of access logs. Files remain after post cancellation or account disconnection. Remove unused files from storage only after checking scheduled posts and drafts. Changing `APP_URL` does not rewrite previously saved URLs.

**Bulk schedule** accepts up to 50 future posts. Upload multiple files or add rows. Choose a profile, caption and local time per row. Duplicate a row for another account, then review all destinations before confirming. Each row has its own request ID. On a partial failure, correct the remaining rows. On a lost response, retry the unchanged batch before closing it or check the planner.

**Copy to draft** creates a private copy of a failed, cancelled or published post. It leaves the original receipt and status intact and excludes automations. Check the platform before copying an unconfirmed delivery. Automated replies cannot be copied into standalone posts.

## Instagram automation

### Owner conversations

Check **Connected accounts** for the selected Instagram profile. A comments subscription alone cannot verify private replies, consent, follow checks or policy clearance. The test harness uses simulated receipts on loopback with disposable profiles. Keep simulation and strict-policy simulation disabled on real services. Do not enable provider-dependent actions without verification and policy approval. Keep the private caption pilot on its own instance and database.

In **Automations**, choose an Instagram profile and **New flow** or **New direct flow**. **Visual** opens on a full-screen canvas. Select **Trigger** to browse recent posts and Reels or enter a post ID. For the profile’s latest 25 posts and Reels, the trigger node shows the image or cover when available. Open **Trigger** or **Preview** for a larger view. New comment flows start with three public reply variations. In **Settings**, edit them, add up to 15 total or remove them all to send only DMs. Postdock picks one variation per eligible comment. Drag the background to pan, scroll or pinch to zoom, and use **Fit diagram** to see the entire flow. Select a node to edit it. Drag an exit to the top of another node or choose its target in the side panel. Click **+** on a connection to insert a step. For branching steps, choose which exit continues to the original destination and connect the remaining exits before publishing. Switch to **Guided** to edit the same messages and links without changing custom paths. Use the phone preview and simulator to check each outcome. Save changes as a private draft. Publish only after reviewing the profile, target and links. Publishing while paused keeps new starts paused. Existing conversations retain their original version, subject to consent, expiry, cancellation and opt-out. Resume does not replay missed events. A copied flow stays disabled until you supply a new target and links, confirm the review and publish.

For a future Reel, publish an **Upcoming post** flow and choose it as the reply source in Planner or Bulk schedule. Review each profile and offer before scheduling. A pending attachment needs the publication receipt to bind. Inspect the saved attachment state and receipt before retrying. Pausing or editing a flow does not replace an existing attachment. Keep legacy direct replies separate.

With an authorized management grant, use `manage_flow` with `action: "report"` and one allowed `accountId`. Filter by flow `id`, immutable `versionId`, `mediaId`, or inclusive UTC dates `from` and `through` in YYYY-MM-DD format. **Analytics → Conversation outcomes** uses the same report. Each row groups matches by media and pinned version on that profile. Dates select when the match was recorded. Later receipts and responses belong to that original group. A skipped match adds no eligible person. Estimated clicks count each tracked link per message once. Clicker share counts each participant once. Both use all distinct eligible participants in the group, including nonresponders. Redirects may include automated traffic. Neither a click nor a receipt proves reading, following or growth caused by the flow.

Install `ffmpeg` and Poppler's `pdfinfo` on the process PATH in development, CI and the owner service before testing private media. Check with `ffmpeg -version` and `pdfinfo -v`. Missing tools block the corresponding audio, video or PDF upload. Store conversation assets under private `MEDIA_DIR/flows/<account>` and back them up with the database. The limit is 8 MiB per asset. After 30 days an asset expires and the next upload for the profile cleans up expired files without draft or version references.

### Trial Reel rollout and rollback

Apply migration `0032` before starting the updated app and worker. It adds the `posts_trial_reel` check as `NOT VALID`, so it doesn't scan `posts` under the table lock; new and changed rows are still checked, and existing rows pass because the column starts false. To mark it validated, run `ALTER TABLE posts VALIDATE CONSTRAINT posts_trial_reel;` on its own after the upgrade. Validation scans without blocking writes. Upgrade all workers that can claim the same queue before exposing Trial Reel scheduling. An older worker does not understand trial intent and could send a normal Reel. Before downgrading, stop new writes and keep the compatible worker until every pending, held, retrying, preparing, sending or uncertain trial has been resolved, cancelled where safe, or reconciled. Older app versions can also edit drafts without showing trial intent: retain a compatible app when Trial Reel drafts remain. Do not drop the trial column or convert pending trials into regular Reels.

### Upgrade and rollback for conversations

1. Back up the database, private media, account encryption key and origin settings. Before upgrading, pause legacy starts, let pending direct replies finish and reconcile uncertain sends against provider receipts. Earlier rows lack the participant binding needed to enforce STOP. Schedule a maintenance window for migrations. Migration `0029` builds a partial index on posts that can block writes.
2. Before a downgrade, stop new scheduling, MCP writes, reruns, campaign creation and all new conversation starts. Pause rules on every profile. Drain or cancel scheduled attachments and campaigns. Keep a compatible worker and authenticated webhook running for existing replies and opt-outs. Let outstanding reminders, waits, delays, exports and all private messaging windows finish or expire. Pause alone leaves existing conversations active.
3. Verify that no eligible, queued, retrying, preparing or sending work remains. Reconcile every uncertain outcome against the provider before retrying. Never start an older worker with outstanding private posts. It cannot recognize conversation deliveries or enforce their pacing. If work or uncertainty remains, keep the compatible release in service.
4. Keep direct rules paused and block new activations until both the webhook and worker enforce recorded STOP requests. Older builds ignore those opt-outs even with an empty queue.
5. Stop the worker gracefully before switching builds. Keep the schema, receipt and replay history, draft and version records, and private files intact. Do not reverse migrations or restore a stale queue. Preserve the original `APP_URL`, encryption key and a compatible handler for issued `/c/` links. Maintain answer expiry and deletion processing. If the previous build cannot preserve these protections, keep the compatible service and roll forward. Recheck readiness, scheduler health, paused profiles and receipt counts before reopening writes.

### Direct replies

Configure the Instagram app's comments webhook at `{APP_URL}/api/instagram` with the value of `INSTAGRAM_VERIFY_TOKEN`. Set `INSTAGRAM_APP_SECRET` before connecting profiles so the app subscribes each one to comments. Reconnect profiles added before webhook setup.

Enabling a rule requires both `INSTAGRAM_APP_SECRET` and `INSTAGRAM_VERIFY_TOKEN` and a connected, unexpired account. Expired accounts queue no new replies. You can still pause their rules in the dashboard or via MCP. Reconnecting leaves paused rules off.

In the Instagram composer, turn on **Enable replies when this post publishes**. Enter one or more keywords or choose **Any comment**. Add a DM, public reply variations or both. The rule applies to the resulting post only. Turning it off removes the attachment when saved. The rule appears under Automations when Postdock records a successful publish receipt. During the brief interval between sending and storing the receipt, comment webhooks for this profile return 503 to request redelivery. Recovery of those events depends on provider retries. Check Instagram manually if the publication is unconfirmed.

**Analytics** shows matched comments and delivery outcomes by Instagram account, media and rule. Older rows without attribution are grouped together. For optional on-demand views, reach, likes, shares and saves, add `instagram_manage_insights` to the Unified Login configuration and reconnect. For legacy Instagram Login, enable [Instagram insights](https://developers.facebook.com/documentation/instagram-platform/insights), set `INSTAGRAM_INSIGHTS=true`, restart and reconnect with `instagram_business_manage_insights`. Follower change compares the current profile count with the first successful insights read for that profile.

Under **Automations → New rule**, choose a profile. Select a recent post or Reel or enter its numeric media ID. Leave that field empty for all media. Enter one or more keywords, one per line, or turn on **Any comment**. A rule matches if the comment contains any of its keywords, regardless of case. Supply a public reply, a private message or both. Changing the profile or media in the editor unchecks **Enable for new comments**. Review the new target before enabling.

Only incoming top-level comment events trigger replies. Existing comments are not fetched. A matching media-specific rule takes priority, then the newest matching rule in that scope. Own comments and nested replies are ignored. Add up to 15 public reply variations and Postdock picks one per comment. When a rule has a private message and a public reply, Postdock waits for the private delivery receipt before queuing the public reply. Both deliveries have separate receipts. Pausing a rule affects future events. Postdock retains the profile and comment IDs even for unmatched events so replaying an event never applies newer rules.

Before rolling back to a build that predates migration `0014`, pause rules that use multiple keywords, reply variations, or both a private message and a public reply. Let pending Instagram posts with attached rules and pending comment deliveries finish, or cancel them before rollback. Older workers may acknowledge a comment before its DM arrives or miss a public reply that is waiting for a DM receipt. Keep the database columns in place.

## Scheduling and hosting

Run one persistent Node process. Use `npm start -- -H 127.0.0.1` locally behind an HTTPS reverse proxy for remote access. Forward the original host. Keep request logs free of authorization headers, OAuth codes and webhook query strings. Serve the app and MCP only to trusted clients. Instagram needs a publicly reachable HTTPS webhook.

For an Instagram Reel, turn on **Trial Reel** in the composer to reach non-followers first on a profile that supports Trial Reels. Upload or select the video, then schedule or publish normally. Trials are not private. Postdock uses manual sharing: if you decide to share it with everyone later, do that in Instagram. Check that the Trial toggle exists in Instagram for the selected profile. A rejected trial is not retried as a standard Reel.

The browser displays local time. Postgres stores instants. Editing a caption preserves the exact delivery instant unless you change the local time field. Newly scheduled Instagram posts have five minutes to begin preparation after their scheduled time. A post that misses that window before starting appears as **Held** in the planner’s **Failed** tab and keeps its media and settings. Use **Reschedule** in the planner or send `save_post` with the current `id`, `revision`, `action: "schedule"` and a new future `scheduledAt`. Existing schedules without a deadline keep their original behavior. Rate limits, connection failures before transmission and temporary media preparation errors get up to three retries after 30 seconds, 2 minutes and 10 minutes. The planner and MCP show the next attempt in `retryAt` and preserve `scheduledAt`. Editing a post resets the retry count.

After a successful send, Postdock keeps retrying the receipt write while the process runs. It never sends the post again. Time spent preparing media does not reduce the retry period. If the process stops before the receipt is saved, only the claim survives. Postdock also retries writes for known failures and retry schedules without repeating the provider request.

The planner and MCP show `preparing` during account lookup and media preparation. The post moves to `sending` immediately before the publish request starts. After a restart, the scheduler moves unresolved claims to Failed once their current phase is 15 minutes old and the database is available. A stopped preparation means no publish request started. A stopped send may have reached the provider. For an uncertain Instagram publish, `reconcile_instagram_publish` checks the saved container using the post’s `accountId`, `id` and `revision`. The scheduler also checks recent uncertain attempts. Instagram can report `PUBLISHED` without providing a media ID. Postdock keeps the outcome unresolved without a verified receipt. Check Instagram before creating another post.

## Private Telegram failure alerts

1. Create a bot with [BotFather](https://t.me/BotFather). Open a private chat with the bot and send it `/start`.
2. Set `TELEGRAM_ALERT_BOT_TOKEN` in the server environment. Use the positive numeric ID of your own private chat for `TELEGRAM_ALERT_CHAT_ID`. The [Bot API](https://core.telegram.org/bots/api#getupdates) returns this as `message.chat.id` on your private update. Keep the bot token out of browser history, screenshots and logs.
3. Restart the Node process. Leave both variables empty to disable alerts. Postdock never picks a publishing chat automatically.

Postdock makes one alert attempt when a post or automated reply enters Failed, including interrupted deliveries and exhausted retries. The alert includes the channel, kind, account and post IDs, attempt count and a short reason. Post bodies, media URLs and credentials stay out of alerts. If Telegram is down, the failed row stays in the planner and the server logs the post ID.

## MCP

Use Streamable HTTP at `{APP_URL}/mcp`. Codex can sign in through Postdock using OAuth. For bearer-token clients, set the client's token to the value of `MCP_TOKEN`. By default the bearer token grants full access to every profile. Store it in the client's secret store and rotate it by changing the server value, restarting and updating clients.

Set `MCP_SCOPE` on the server to `read` for listings, `draft` to also create private drafts, `schedule` to also schedule future posts and edit or cancel pending posts, or `full` for unrestricted access. Optionally set `MCP_ACCOUNT_IDS` to comma-separated Postdock account UUIDs. When set, supply one allowed `accountId` for `list_posts` and each new post, including drafts. A bearer token with `full` and no account list can also manage rules and disconnect. A Codex grant with **Schedule with comment replies** can attach a rule to a new scheduled Instagram post when the server allows `full`. The account list applies to those posts. Invalid or blank permission settings deny MCP access. Restart and refresh tool discovery after changes.

The `connect_account` MCP tool has been removed. For new or expired connections, use **Connected accounts → Add account** in the signed-in dashboard to authorize with OAuth or import a token privately. Refresh tool discovery in existing clients and replace onboarding calls with `list_accounts` to verify the connection. Never put provider credentials in tool arguments or chat.

### Connect an AI agent

Sign in, open **MCP server**, choose **Codex**, **Claude Code** or **Cursor**, and select **Copy setup prompt**. Paste it into the selected agent on your machine. It configures a user-level MCP connection and installs the [Postdock skill](public/skills/postdock/SKILL.md) from `{APP_URL}/skills/postdock/SKILL.md`. The skill is public and contains no credentials.

For Codex, follow the browser sign-in steps below. For Claude Code and Cursor, set `POSTDOCK_MCP_TOKEN` privately in the environment that launches your agent using the server’s `MCP_TOKEN` value. Keep it out of chat and restart the client if needed. For every client, ask it to use Postdock to list your connected accounts. A successful `list_accounts` response confirms access even when the list is empty.

The dashboard also provides a prompt preview, a skill download and manual configuration for each client. Use HTTPS for remote access. A loopback URL works only when the agent can reach Postdock on the same machine.

### Manual Codex setup

Add this entry to your Codex user configuration at `$CODEX_HOME/config.toml` (defaults to `~/.codex/config.toml`), using your Postdock URL. When switching an existing bearer-token setup to OAuth, remove `bearer_token_env_var` from the Postdock entry.

```toml
[mcp_servers.postdock]
url = "http://localhost:3467/mcp"

[mcp_servers.postdock.oauth]
client_id = "postdock-codex"
callback_url = "http://127.0.0.1/callback"
```

Run `codex mcp login postdock` in a local terminal. Sign in to Postdock and choose **View only** to browse, **View and schedule** to create drafts and schedule, edit or cancel pending posts, or **Schedule with comment replies** to also attach rules to future Instagram posts. Choose **Schedule and manage comment replies** to also configure comment DMs on published Instagram posts. Choose **Schedule and manage social engagement** to authorize public replies, eligible direct messages and post-specific social reply rules for the selected accounts. Existing grants keep their original permissions. Server permission and account limits still apply. To disconnect Codex, open **MCP server → Codex access** and revoke the connection.

Verify with `list_accounts` only. Once verified, you can try creating a private draft with `save_post` if you approved write access. Confirm the returned ID in `list_posts`.

```json
{"channel":"linkedin","kind":"text","action":"draft","body":"Private test draft"}
```

For scheduling, use a connected `accountId`, `action: "schedule"`, a future `scheduledAt` with an explicit offset and a fresh UUID in `requestId`. Use `action: "publish"` only for immediate delivery. Both new delivery actions require a fresh `requestId`. A draft can omit it. On a lost response, retry with the same UUID, action, destination, content and scheduled instant. UUIDs are case-insensitive. This returns the original row in its current state, even after editing. A conflicting request or a key predating request fingerprints is rejected. Check `list_posts` before doing anything else.

For an Instagram Reel, add `"isTrialReel":true` to request a Trial Reel. Omit the field on edits to keep the saved setting; pass `false` to explicitly turn it off. Check `list_posts` for the saved trial intent and delivery status. Postdock doesn't report whether the creator later shared the trial with everyone.

For an Instagram carousel, send `"kind":"carousel"` and `"mediaUrls":["https://example.org/slide-1.jpg","https://example.org/slide-2.jpg"]` in slide order. Set `"isAiGenerated":true` to request Instagram’s AI info label.

With explicit approval, attach a rule in `save_post` when scheduling an Instagram post with a comment replies grant. An unrestricted bearer client can also attach it when publishing immediately. Use `automation` with `enabled: true`, a `trigger`, and `dm`, `publicReplies` or both. Legacy `keyword` and `reply` fields are accepted in place of `trigger` and `publicReplies`. Put the URLs you want commenters to receive in `dm`. Omit automation when editing a scheduled post to keep the existing rule. Pass `automation: null` to clear it. The rule activates for the post after its publish receipt. In the dashboard, attach the same rule while scheduling or create it under **Automations** for an already published carousel.

Use `set_instagram_comment_dm` for a published Instagram post. Supply its `accountId`, `postId` (Postdock UUID or numeric Instagram media ID), `dm` and `enabled`. Set `trigger` to `{"type":"keywords","keywords":["Link","Jobs"]}` or `{"type":"any_comment"}`. A legacy `keyword` string is also accepted on its own. Use a fresh `requestId` UUID to create. To edit or pause, supply the rule’s reviewed `id` and `revision` from `list_rules`. The server must allow `MCP_SCOPE=full`, and the tool honors the allowed account list.

If a rule already exists on that post, the dedicated tool returns a conflict. The generic `save_rule` tool still accepts multiple rules on the same post and applies the existing precedence for matching comments.

Use `publicReplies` to supply up to 15 public reply variations in `save_post` automation, `set_instagram_comment_dm` or `save_rule`. Send an empty array to clear the variations. Omit the field when editing with `set_instagram_comment_dm` to keep the current public replies. Legacy clients can still send one `reply` to `save_rule`.

For a new `save_rule`, send a fresh UUID in `requestId` and reuse it only for retries of the same creation. An identical retry returns the current rule, even after edits or a pause. Postdock keeps the request UUID, rule ID and original request hash after deletion to prevent a delayed retry from reactivating the rule. Use a new UUID to intentionally create a new rule.

For every enabled `save_rule` request, including edits, send a numeric `mediaId` string for one post or Reel, or set `profileWide: true` for all media. Sending both or neither is rejected. A disabled rule can omit both.

For `cancel_post` and `delete_rule`, supply `id` and `revision` from the reviewed row in `list_posts` or `list_rules`. On a scheduling grant or account-limited connection, also pass the existing `accountId` to `cancel_post`. Refresh and review again on a conflict.

To edit a draft or scheduled post, send its reviewed `id` and `revision` from `list_posts` and the fields you want to change. On a scheduling grant or account-limited connection, also pass the existing `accountId`. Omit `requestId` on edits. Omitted fields are retained. Pass `isAiGenerated: false` to turn off the AI label request. When saving a draft, attached comment automation is cleared. For edits with `save_rule`, provide the reviewed rule revision and all desired fields. On conflict, review the current record before retrying.

### Upload Instagram media directly from MCP

Use a private [Cloudflare R2 bucket](https://developers.cloudflare.com/r2/api/tokens/) and a bucket-scoped token that can read, write and delete objects. Set these variables in the Postdock server environment. Keep the R2 credentials out of chat and MCP arguments.

| Variable | Value |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | R2 access key ID |
| `AWS_SECRET_ACCESS_KEY` | R2 secret access key |
| `AWS_ENDPOINT_URL_S3` | R2 S3 endpoint, such as `https://<account-id>.r2.cloudflarestorage.com` |
| `AWS_REGION` | `auto` |
| `STORAGE_BUCKET` | Private bucket name, such as `uploads` |

1. For each file, call `prepare_media_upload` with the target Instagram `accountId`, the file’s `contentType` and its exact `sizeBytes`. Use `image/jpeg` up to 8 MB, or `video/mp4` or `video/quicktime` up to 100 MiB. Convert PNG photos to JPEG on the local machine before requesting an upload. The tool returns `uploadUrl`, `uploadHeaders`, `uploadToken` and `expiresAt`.
2. From the machine with the file, send an HTTP `PUT` to `uploadUrl` before `expiresAt`. Use all returned `uploadHeaders` and send the raw file bytes as the body. The file goes straight to R2. Keep the signed URL and upload token out of chat and logs.
3. After all uploads succeed, call `save_post` with the same `accountId` and `channel: "instagram"`. For one photo or Reel, use `kind: "image"` or `kind: "video"` and pass its token as `mediaUploadToken`. For a carousel, use `kind: "carousel"` and pass 2–20 photo or video tokens as `mediaUploadTokens` in slide order. Choose either upload tokens or public media URLs for the entire carousel. Each upload attaches to one post. Set the caption, schedule and `isAiGenerated` as needed, then verify the post with `list_posts`.

For an optional Reel cover, send `coverUrl` with a public HTTPS JPEG URL or upload a separate JPEG and pass its token as `coverUploadToken`. Either works with a public or privately uploaded video. When editing a Reel on the same account, omit both fields to keep its cover or pass `coverUrl: null` to remove it. Verify `coverUrl` or an entry with `role: "cover"` in `r2Media` via `list_posts`.

If the upload response is lost, call `inspect_media_upload` with the same `accountId` and `mediaUploadToken`. A completed file remains usable after its upload URL expires. Request a new upload link for an expired, missing file. When editing a post without changing its Instagram account or kind, omit all media fields to keep its existing R2 uploads. At delivery, Postdock verifies the original storage identity before creating fresh download URLs for Instagram. Restore the original R2 configuration before processing assets bound to it. Assets created before location tracking require explicit migration. Dashboard uploads continue to use the server’s `MEDIA_DIR`.

Postdock deletes attached R2 objects after a verified publish receipt and after the upload URLs expire. The planner and `list_posts` show pending cleanup and errors. If a bucket change blocks cleanup, restore the original configuration. Postdock keeps failed, cancelled and uncertain assets available while their outcome is reviewed.

To reuse assets from a cancelled or definitively unpublished post, call `recover_post_media` with the existing `accountId`, `id`, `revision` and a fresh `requestId`. The ordered assets move to a new private draft for that account. The original post keeps its delivery history. Use the same request ID on an identical retry. If publication remains uncertain, check the original post before creating another delivery.

To delete an unattached object with the owner’s approval, call `discard_media_upload` with its original `accountId` and `mediaUploadToken` once the upload URL has been expired for a minute. If R2 deletion fails or its response is lost, retry with the same token. A recorded discard keeps the asset from being attached during retries.

Apply migrations `0015` through `0020` before starting this build. Older workers cannot distinguish private Reel covers from videos. Before rolling back, let posts with covers or R2 uploads finish publishing and complete cleanup, or cancel the posts and manage their uploads separately.

## Verification

Run `npm run typecheck`, `npm test` and `npm run build`. After schema edits run `npm run db:generate` and review the SQL before migrating.

**Both the delivery and end-to-end tests erase data in the disposable local `postdock_test` database.** They clear all beta codes, users, workspaces, sessions and drafts, along with accounts, posts, comments, rules, rule requests, MCP grants, refresh tokens and media discard records. Keep the beta instance on a separate database.

The delivery test uses fake provider responses. Set `TEST_DATABASE_URL` to the local Postgres URL for `postdock_test`, run `DIRECT_URL="$TEST_DATABASE_URL" npm run db:migrate`, then run `npm test` with that variable exported. Without it the delivery test skips.

### End-to-end tests

Run the two database suites sequentially because they reset the same tables. Use a separate checkout or unpack the source archive in a fresh directory if another Postdock process is using the current build.

With Chrome installed and port 3487 free, run the following from the project root. Set `TEST_DATABASE_URL` to a local Postgres URL for `postdock_test` without query parameters before running these commands.

```sh
: "${TEST_DATABASE_URL:?Set the disposable local test database URL}"
npm ci --include=dev
DIRECT_URL="$TEST_DATABASE_URL" npm run db:migrate
npm run typecheck && npm test && npm run build && npm run test:e2e
```

The end-to-end suite starts its own production server, signs in with a temporary owner, exercises the UI in headless Chrome and calls the MCP endpoint with the SDK. It stops and restarts that server to test delivery recovery. Provider responses and OAuth consent are simulated. No real account credentials or live publications are needed.

## Draft-only SaaS beta

The owner dashboard remains single-owner and public signup stays off. This
first SaaS slice adds a separate private preview at `/beta`: invited creators
can sign up, sign in and save up to 50 private caption drafts per workspace.
Delete a draft to free a slot. Drafts stay separate from the owner queue
and cannot publish. The beta session cannot
open the owner dashboard, connect social accounts, use MCP or manage replies.

Use a **separate instance and database** with migrations through 0023. Set
`OWNER_EMAIL` to the reserved owner address and `POSTDOCK_BETA_INVITE_SECRET`
to an independent lowercase 32-byte hex secret generated with
`openssl rand -hex 32`. Leave the secret unset on the owner instance.
Without it, `/beta` is unavailable.

### Isolated caption pilot

Build without any environment files. For a separate pilot process, set
`POSTDOCK_PILOT=1`, its own `APP_URL`, a dedicated `DATABASE_URL` for
`postdock_pilot` and the two beta settings above. Use the same minimal
environment for the operator CLI. Keep the migration URL out of the
web process and CLI. Use a dedicated database role, secret store, host
and log directory. Never share a media mount, storage bucket, job runner
or provider credentials with the owner. Block outbound provider traffic.

Only `/beta`, the app's static assets, `/api/live` and `/api/ready` are
available. The pilot starts no owner jobs. Probe both health paths for
204 and verify `/api/scheduler` returns 404. Stop the process to disable
the pilot. Keep its data and credentials isolated during rollback.

For local verification, migrate a fresh `postdock_pilot_test` database
on loopback. Set `PILOT_TEST_DATABASE_URL` to that URL without query
parameters, set `CHROME_PATH` and run `node tests/pilot.mjs` against
a production build. This uses port 3491 and retains two synthetic
workspaces and drafts for restore testing.

See [private beta acceptance and rollback](docs/private-beta-acceptance.md) for the release checks and draft-preserving rollback procedure.

### Private invitations and recovery

Use the operator CLI with the same beta database and secret as the app.
Confirm the intended creator and deliver each code privately **only to the
registered address**. The creator proves access by entering that code. For
recovery verify the request through the existing registered channel first.
Never send a code to an alternate address supplied in a request. The CLI
does not send email. Keep terminal output out of tickets, logs and chat.

```sh
# Invite a new creator for 48 hours.
node --import tsx scripts/beta-invite.ts creator@example.com
# Cancel the pending invite or recovery code for this address.
node --import tsx scripts/beta-invite.ts creator@example.com --revoke
# After verifying an existing creator, issue a 15-minute recovery code.
node --import tsx scripts/beta-invite.ts creator@example.com --reset
```

Each code works once and only for its address and purpose. Reissuing
replaces the pending code. Rotation of the beta secret invalidates all
pending codes. After upgrading to migration 0022, reissue all outstanding
invites. The form now accepts only the new 64-character codes. The old
78-character invites no longer work.
None of these operations signs out existing users. A completed password
reset signs out all of that creator's devices and keeps their private drafts.
Use **Reset your password** on the signed-out beta page and then sign in
with the new password.

Verify two creators in separate browsers. Each should see only their own
drafts after a reload. Sign out and back in, then check that the owner
dashboard and MCP still require independent credentials. See the
[ownership map](docs/beta-ownership.md) for resource boundaries.

Keep public registration closed. Each action allows 15 attempts per browser
and 40 per email per minute in one server process. Clearing cookies resets
the browser count. Apply per-client limits at the trusted reverse proxy to
prevent clients that discard cookies from filling the shared queue or
exhausting the per-action limit on tracked identities. Social
connections, uploads, publishing and automation remain out of scope.
