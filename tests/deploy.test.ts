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
    touch "$TMPDIR/aws.called"
    echo '{"accessDetails":{"ipAddress":"52.63.122.134","username":"ubuntu","privateKey":"fake","certKey":"fake"}}'`);
  stub("ssh", `
    printf '%s' "\${!#}" > "$TMPDIR/remote-script"
    cat > "$TMPDIR/upload"`);
  stub("curl", "echo 204");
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
