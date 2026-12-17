# Private creator pilot

`npm run deploy:prod` targets the owner instance. The guard ships independently
of the beta runtime. Older checkouts can still upload local Meta settings.
Use the guarded script for every owner release. Provision the pilot only from a build that implements
`POSTDOCK_PILOT=1` and passes the checks below. Keep it invite-only and limited
to private caption drafts.

## Isolate the service

- Give the pilot its own origin, service account, build directory, logs and
  secret store. Keep it off the owner host and restrict traffic to testers.
  Build in a fresh checkout without local environment files. Record
  `git rev-parse HEAD`, verify it matches the reviewed SHA and check that
  `git status --porcelain` succeeds with no output before building.
- Use a new PostgreSQL database named `postdock_pilot` and a role that cannot
  access owner data. Reserve `postdock_pilot_test` for disposable rehearsals.
  Use a separate migration role with `DIRECT_URL` for this same pilot database
  only during `npm run db:migrate`. Never import the owner database.
- Supply the runtime with `POSTDOCK_PILOT=1`, the pilot `APP_URL` and
  `DATABASE_URL`, the reserved `OWNER_EMAIL` and an independent
  `POSTDOCK_BETA_INVITE_SECRET` generated with `openssl rand -hex 32`.
  Keep owner login credentials, provider settings and MCP tokens out.
- Provision no media mounts, buckets, queue workers, refresh jobs or scheduler.
  Use an isolated filesystem. Allow only the beta, static assets and the two
  health probes at the proxy. Deny outbound provider traffic.

## Release evidence

1. Before changing the pilot, record the owner release ID, owner sign-in,
   draft visibility, MCP authorization and live, ready and scheduler health.
   Use approved test accounts. Never publish a post as a check.
2. Back up the pilot database before each migration. Restore the encrypted
   backup to a fresh isolated database with no public traffic. Verify the
   migration history, creator and draft counts, and a synthetic draft per
   workspace. Keep restore credentials separate. Record the backup ID,
   restore time and results without recording captions or secrets.
3. After startup, check the deployed SHA against the build. Probe `/api/live`
   and `/api/ready` locally and separately through the pilot's public DNS
   and TLS path from an authorized client. Both should return 204. A local
   probe or pinned IP alone cannot verify the public path.
4. Exercise two invitations in separate browser contexts. Confirm private
   drafts survive sign-out and reload, with no owner dashboard, MCP,
   publishing or scheduler access. Repeat the owner checks from step 1.
   Record any changes and stop the pilot if isolation or owner checks fail.
   Keep pilot storage intact during rollback.
