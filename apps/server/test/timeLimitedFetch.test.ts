import { test } from "node:test";
import assert from "node:assert/strict";
import { timeLimitedFetch } from "../src/timeLimitedFetch.js";

// A fetch that never answers on its own, only gives up when its signal aborts, like a hung Supabase.
const hangsUntilAborted = (_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));

test("gives up on a call that never answers", async (t) => {
  t.mock.method(globalThis, "fetch", hangsUntilAborted);
  const started = performance.now();
  await assert.rejects(timeLimitedFetch(50)("https://example.supabase.co/rest/v1/queue_items"), { name: "TimeoutError" });
  assert.ok(performance.now() - started < 1000);
});

test("a caller's own cancel still works alongside the limit", async (t) => {
  t.mock.method(globalThis, "fetch", hangsUntilAborted);
  const mine = new AbortController();
  const call = timeLimitedFetch(10_000)("https://example.supabase.co/rest/v1/queue_items", { signal: mine.signal });
  mine.abort();
  await assert.rejects(call, { name: "AbortError" });
});

test("a call that answers in time is passed through untouched", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("[]", { status: 200 }));
  assert.equal(await (await timeLimitedFetch(50)("https://example.supabase.co/rest/v1/queue_items")).text(), "[]");
});
