import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "postdock-deploy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name);
  // Do not let any command fall back to a real cloud CLI or SSH client.
  symlinkSync(process.execPath, path("node"));
  for (const name of ["git", "mktemp", "cat", "touch", "rm"]) {
    const command = execFileSync("/bin/sh", ["-c", "command -v " + name], { encoding: "utf8" });
    symlinkSync(command.trim(), path(name));
  }
  const stub = (name: string, script: string) =>
    writeFileSync(path(name), "#!/bin/bash\nset -eu\n" + script, { mode: 0o700 });
  stub("aws", `
    echo "$*" >> "$TMPDIR/aws.called"
    case "$*" in
      *get-instance-port-states*)
        echo "{\\"portStates\\":[{\\"fromPort\\":22,\\"toPort\\":22,\\"state\\":\\"open\\",\\"protocol\\":\\"tcp\\",\\"cidrs\\":[\\"\${EXISTING_CIDR:-192.0.2.1/32}\\"]}]}"
        exit 0 ;;
      *open-instance-public-ports*|*close-instance-public-ports*) exit 0 ;;
      *get-instance-access-details*) [[ -z "\${DENY_ACCESS:-}" ]] || exit 1 ;;
      *) exit 2 ;;
    esac
    echo '{"accessDetails":{"ipAddress":"52.63.122.134","username":"ubuntu","privateKey":"fake","certKey":"fake"}}'`);
  stub("ssh", `
    printf '%s' "\${!#}" > "$TMPDIR/remote-script"
    cat > "$TMPDIR/upload"
    exit "\${SSH_STATUS:-0}"`);
  stub("curl", `case "$*" in *checkip.amazonaws.com*) echo 203.0.113.17 ;; *) echo 204 ;; esac`);
  const cwd = path("repo");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: dir, TMPDIR: dir, HOME: dir, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "-q");
  writeFileSync(join(cwd, "source.ts"), "export {};");
  mkdirSync(join(cwd, ".hidden/sub"), { recursive: true });
  for (const file of [".env", ".env.example", ".hidden/.env", ".hidden/sub/.env.production.local"]) {
    writeFileSync(join(cwd, file), "INSTAGRAM_APP_SECRET=synthetic\n");
  }
  git("add", "-f", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "fixture");
  const deploy = (settings = {}) => spawnSync("/bin/bash", [resolve("scripts/deploy-prod.sh")], {
    cwd, encoding: "utf8", env: { ...env, ...settings },
  });
  return { path, cwd, deploy, revision: git("rev-parse", "HEAD") };
}

test("owner deploy stops before AWS for pilot settings or a dirty checkout", (t) => {
  const { path, cwd, deploy } = fixture(t);
  for (const settings of [{ POSTDOCK_PILOT: "1" }, { POSTDOCK_BETA_INVITE_SECRET: "synthetic" }, { POSTDOCK_PILOT: "" }]) {
    const result = deploy(settings);
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr + result.stdout, /synthetic/);
  }
  writeFileSync(join(cwd, "dirty.ts"), "");
  assert.match(deploy().stderr, /Commit or stash/);
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    writeFileSync(join(cwd, name), "POSTDOCK_PILOT=\nINSTAGRAM_APP_SECRET=synthetic\n");
    const result = deploy();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /owner-only/);
    assert.doesNotMatch(result.stderr + result.stdout, /synthetic/);
    rmSync(join(cwd, name));
  }
  assert.equal(existsSync(path("aws.called")), false);
});

test("owner deploy uploads only the source archive and keeps local Meta settings private", (t) => {
  const { path, deploy, revision } = fixture(t);
  const result = deploy();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(`Deployed ${revision}`));
  assert.doesNotMatch(result.stderr + result.stdout, /synthetic/);
  assert.equal(execFileSync("tar", ["-tzf", path("upload")], { encoding: "utf8" }).trim(), "source.ts");
  const remote = readFileSync(path("remote-script"), "utf8");
  assert.match(remote, /release\.sh" "\$src" \|\|/);
  assert.doesNotMatch(remote, /instagram\.env|synthetic/);
});

test("deploy removes only the SSH access it requested, including after SSH failure", (t) => {
  const { path, deploy } = fixture(t);
  for (const settings of [{}, { SSH_STATUS: "17" }, { EXISTING_CIDR: "203.0.113.0/24" }, { DENY_ACCESS: "1" }]) {
    const result = deploy(settings);
    assert.equal(result.status === 0, !settings.SSH_STATUS && !settings.DENY_ACCESS, result.stderr);
    const mutations = readFileSync(path("aws.called"), "utf8").split("\n").filter(line => line.includes("instance-public-ports"));
    if (settings.EXISTING_CIDR || settings.DENY_ACCESS) {
      assert.deepEqual(mutations, []);
    } else {
      assert.equal(mutations.length, 2);
      assert.match(mutations[0], /open-instance-public-ports/);
      assert.match(mutations[1], /close-instance-public-ports/);
      for (const command of mutations) assert.match(command, /203\.0\.113\.17\/32/);
    }
    rmSync(path("aws.called"));
  }
});
