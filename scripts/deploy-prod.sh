#!/usr/bin/env bash
set -euo pipefail

# This command targets the owner host only. Never mix in pilot settings.
if (( $# != 0 )); then
  echo "Production deploys accept no arguments or settings files." >&2
  exit 1
fi
if ! node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
function check(settings) {
  if (settings.POSTDOCK_PILOT !== undefined || settings.POSTDOCK_BETA_INVITE_SECRET) process.exit(1);
}
check(process.env);
for (const path of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  try {
    check(parseEnv(readFileSync(path, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") process.exit(1);
  }
}
JS
then
  echo "Cannot verify owner-only settings. Use a separate checkout without pilot or beta configuration." >&2
  exit 1
fi

changes=$(git status --porcelain)
if [[ -n $changes ]]; then
  echo "Commit or stash your changes first. Production deploys the current Git commit." >&2
  exit 1
fi
revision=$(git rev-parse --verify HEAD^{commit})
echo "Deploying $revision to https://postdock.yagyaraj.com"

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
aws lightsail get-instance-access-details --region ap-southeast-2 \
  --instance-name postdock-vm --protocol ssh --output json |
  node --input-type=module -e '
    import { readFileSync, writeFileSync } from "node:fs";
    const raw = readFileSync(0, "utf8");
    if (!raw) process.exit(1);
    const { accessDetails: access } = JSON.parse(raw);
    if (access.ipAddress !== "52.63.122.134" || access.username !== "ubuntu")
      throw Error("Unexpected Lightsail instance. Verify the production IP and SSH host key.");
    writeFileSync(process.argv[1], access.privateKey.trim() + "\n");
    writeFileSync(process.argv[1] + "-cert.pub", access.certKey.trim() + "\n");
  ' "$tmp/key"

echo '52.63.122.134 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICey1nIFIxbHK3nJNOe3el7QsooK3VnP4d74XMigzORC' > "$tmp/known_hosts"
echo "Building on Lightsail. This can take a few minutes."
git archive --format=tar.gz --output="$tmp/source.tar.gz" "$revision" -- . ':(exclude,glob)**/.env*'
ssh -i "$tmp/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=12 \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/known_hosts" \
  ubuntu@52.63.122.134 '
    set -eu
    umask 077
    upload=$(mktemp -d)
    trap '\''rm -rf "$upload"'\'' EXIT
    src="$upload/source"
    mkdir "$src"
    # The build and migration users need to read the staged source after ownership changes.
    (umask 022; tar -xzf - -C "$src")
    sudo systemd-run --unit=postdock-deploy --wait --collect \
      /bin/bash "$src/scripts/release.sh" "$src" || {
        sudo journalctl -u postdock-deploy -n 30 --no-pager
        exit 1
      }
  ' < "$tmp/source.tar.gz"

for endpoint in live ready scheduler; do
  status=$(curl -sS --max-time 10 --resolve postdock.yagyaraj.com:443:52.63.122.134 \
    -o /dev/null -w '%{http_code}' "https://postdock.yagyaraj.com/api/$endpoint")
  echo "/api/$endpoint $status"
  [[ $status == 204 ]]
done
echo "Deployed $revision to https://postdock.yagyaraj.com"
