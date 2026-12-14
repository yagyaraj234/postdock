#!/usr/bin/env bash
# Runs on Lightsail in a single systemd unit, independent of the SSH connection.
set -euo pipefail

live=/opt/postdock
previous=/opt/postdock.previous
runtime_env=/etc/postdock.env
stage=$(mktemp -d /opt/postdock-build.XXXXXXXX)
env_stage=
trap 'rm -rf "$stage"; [[ -z $env_stage ]] || rm -rf "$env_stage"' EXIT
if [[ -s ${2:-} ]]; then
  env_stage=$(mktemp -d /etc/.postdock-env.XXXXXXXX)
  install -m 600 "$2" "$env_stage/instagram"
fi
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
if [[ -n $env_stage ]]; then
  cp -p "$runtime_env" "$env_stage/previous"
  cp -p "$runtime_env" "$env_stage/next"
  awk -F= '
    NR == FNR { keys[$1] = 1; next }
    { key = $1; gsub(/^[[:space:]]+|[[:space:]]+$/, "", key) }
    NF < 2 || !(key in keys)
  ' "$env_stage/instagram" "$runtime_env" > "$env_stage/next"
  cat "$env_stage/instagram" >> "$env_stage/next"
fi
rm -rf "$previous"
systemctl stop postdock
rollback() {
  echo "Release failed. Restoring previous build." >&2
  systemctl stop postdock
  if [[ -d $previous ]]; then
    if [[ -d $live ]]; then mv "$live" "$stage"; fi
    mv "$previous" "$live"
  fi
  if [[ -n $env_stage ]]; then mv -f "$env_stage/previous" "$runtime_env"; fi
  systemctl start postdock
  wait_for_startup
  echo "Previous release is healthy." >&2
}
trap rollback ERR
mv "$live" "$previous"
mv "$stage" "$live"
if [[ -n $env_stage ]]; then mv -f "$env_stage/next" "$runtime_env"; fi
systemctl start postdock
wait_for_startup
