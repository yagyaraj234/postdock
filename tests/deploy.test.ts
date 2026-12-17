import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "postdock-deploy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name: string) => join(dir, name);
  // Do not let any command fall back to a real cloud CLI or SSH client.
  symlinkSync(process.execPath, path("node"));
  for (const name of ["mktemp", "cat", "touch", "rm"]) {
    const command = execFileSync("/bin/sh", ["-c", "command -v " + name], { encoding: "utf8" });
    symlinkSync(command.trim(), path(name));
  }
  const stub = (name: string, script: string) =>
    writeFileSync(path(name), "#!/bin/bash\nset -eu\n" + script, { mode: 0o700 });
  stub("git", `
    case "$1" in
      status) printf '%s' "$DIRTY" ;;
      rev-parse) echo synthetic-revision ;;
      archive) printf 'source only' > "\${3#--output=}" ;;
      *) exit 1 ;;
    esac`);
  stub("aws", `
    touch aws.called
    echo '{"accessDetails":{"ipAddress":"52.63.122.134","username":"ubuntu","privateKey":"fake","certKey":"fake"}}'`);
  stub("ssh", `
    printf '%s' "\${!#}" > remote-script
    cat > upload`);
  stub("curl", "echo 204");
  const deploy = (settings = {}) => spawnSync("/bin/bash", [resolve("scripts/deploy-prod.sh")], {
    cwd: dir, encoding: "utf8",
    env: { NODE_ENV: "test", PATH: dir, TMPDIR: dir, DIRTY: "", ...settings },
  });
  return { path, deploy };
}

test("owner deploy stops before AWS for pilot settings or a dirty checkout", (t) => {
  const { path, deploy } = fixture(t);
  for (const settings of [{ POSTDOCK_PILOT: "1" }, { POSTDOCK_BETA_INVITE_SECRET: "synthetic" }, { DIRTY: "M file" }]) {
    const result = deploy(settings);
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr + result.stdout, /synthetic/);
  }
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    writeFileSync(path(name), "POSTDOCK_PILOT=1\nINSTAGRAM_APP_SECRET=synthetic\n");
    const result = deploy();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /owner-only/);
    assert.doesNotMatch(result.stderr + result.stdout, /synthetic/);
    rmSync(path(name));
  }
  assert.equal(existsSync(path("aws.called")), false);
});

test("owner deploy uploads only the source archive and keeps local Meta settings private", (t) => {
  const { path, deploy } = fixture(t);
  writeFileSync(path(".env"), "INSTAGRAM_APP_SECRET=local-secret\nINSTAGRAM_APP_ID=local-meta\n");
  const result = deploy();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deployed synthetic-revision/);
  assert.doesNotMatch(result.stderr + result.stdout, /local-secret|local-meta/);
  assert.equal(readFileSync(path("upload"), "utf8"), "source only");
  const remote = readFileSync(path("remote-script"), "utf8");
  assert.match(remote, /release\.sh" "\$src" \|\|/);
  assert.doesNotMatch(remote, /instagram\.env|local-secret|local-meta/);
});

test("release rejects the legacy settings argument before staging", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "postdock-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync("/bin/bash", [resolve("scripts/release.sh"), "source", "instagram.env"], {
    cwd: dir, env: { NODE_ENV: "test", PATH: dir }, encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /only the source directory/);
});
