import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Starts the real server the way Render does, but with no Supabase keys. Online, that must
// stop at once: the fallback is sample posts with login off, open to anyone with the link.
test("online without the Supabase keys, the server refuses to start", () => {
  const run = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { PATH: process.env.PATH, NODE_ENV: "production", PORT: "0" },
    encoding: "utf8",
    timeout: 15_000, // if it starts instead, it never exits on its own: fail, don't hang
  });
  assert.equal(run.status, 1, `expected a refusal, got status ${run.status} (signal ${run.signal})`);
  assert.match(run.stderr, /Render > Environment/);
});
