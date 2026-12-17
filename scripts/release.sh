#!/usr/bin/env bash
# Runs on Lightsail in a single systemd unit, independent of the SSH connection.
set -euo pipefail

# Refuse legacy clients that send a second argument with local Meta settings.
if (( $# != 1 )); then
  echo "Owner releases accept only the source directory." >&2
  exit 1
fi

live=/opt/postdock
previous=/opt/postdock.previous
stage=$(mktemp -d /opt/postdock-build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
test -s /etc/postdock-migrate.env
cp -a "$1/." "$stage/"
chown -R postdock:postdock "$stage"
cd "$stage"
export NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1152
runuser -u postdock -- npm ci --include=dev --no-audit --no-fund
runuser -u postdock -- npm run build
chown -R root:postdock "$stage"
chmod 750 "$stage"
install -d -o postdock -g postdock -m700 .next/cache

# Keep the direct Neon URL out of the build and the running web process.
systemd-run --quiet --wait --collect --pipe --uid=postdock --working-directory="$stage" \
  -p EnvironmentFile=/etc/postdock-migrate.env /usr/local/bin/npm run db:migrate \
  >/dev/null 2>&1 || { echo "Database migration failed. Current release still running."; exit 1; }

healthy() {
  local endpoint
  for endpoint in live ready scheduler; do
    [[ $(curl -s --max-time 5 -o /dev/null -w '%{http_code}' \
      "http://127.0.0.1:3467/api/$endpoint") == 204 ]] || return 1
  done
}

wait_for_startup() {
  for attempt in {1..20}; do
    sleep 2
    if healthy; then return 0; fi
  done
  echo "Timed out waiting for Postdock." >&2
  return 1
}

cd /opt
test -d "$live"
rm -rf "$previous"
systemctl stop postdock
rollback() {
  echo "Release failed. Restoring previous build." >&2
  systemctl stop postdock
  if [[ -d $previous ]]; then
    if [[ -d $live ]]; then mv "$live" "$stage"; fi
    mv "$previous" "$live"
  fi
  systemctl start postdock
  wait_for_startup
  echo "Previous release is healthy." >&2
}
trap rollback ERR
mv "$live" "$previous"
mv "$stage" "$live"
systemctl start postdock
wait_for_startup
