import assert from "node:assert/strict";
import test from "node:test";
import { resetDatabase, testDatabaseUrl } from "./database.mjs";

test("reject database overrides and non-local URLs before connecting", () => {
  const url = "postgresql://127.0.0.1:5432/postdock_test";
  assert.equal(testDatabaseUrl(url).href, url);
  for (const invalid of [
    "invalid", "postgres://remote/postdock_test", "http://localhost/postdock_test",
    "postgres://localhost/prod", url + "?dbname=prod", url + "?host=remote", url + "#frag",
    url + "?", url + "#",
  ]) assert.throws(() => testDatabaseUrl(invalid), /disposable/);
});

test("cleanup checks the database and server on the same connection", async () => {
  let cleared = 0;
  const reset = (name: string, host: string | null) =>
    resetDatabase({
      begin: (run: (query: (sql: TemplateStringsArray) => unknown) => Promise<void>) =>
        run(([query]) => {
          if (query.startsWith("truncate")) cleared++;
          return [{ name, host }];
        }),
    });
  await assert.rejects(reset("prod", "127.0.0.1"));
  await assert.rejects(reset("postdock_test", "192.0.2.1"));
  await assert.rejects(reset("postdock_test", null));
  assert.equal(cleared, 0);
  await reset("postdock_test", "127.0.0.1");
  assert.equal(cleared, 1);
});
