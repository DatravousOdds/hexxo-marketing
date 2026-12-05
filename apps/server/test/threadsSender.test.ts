import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueueItem } from "@hexxo/shared";
import { MemoryConnectionStore } from "../src/connections.js";
import { PUBLISH_WAIT_MS, threadsSender } from "../src/publish/threads.js";
import { PostByHand, SendRefused, realSender } from "../src/publish/senders.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";

const NOW = Date.parse("2026-12-03T18:00:00Z");
const signal = new AbortController().signal;

async function threadsPost(caption = "New drops this week", link = "https://hexxo.store/?utm_source=threads") {
  return new MemoryQueueStore().addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "threads", scheduledFor: "2026-12-03T12:00:00-06:00",
    content: { kind: "post", caption, hashtags: ["sneakers"], link },
  });
}

async function connected(expiresAt = "2027-01-31T15:00:00.000Z") {
  const connections = new MemoryConnectionStore();
  await connections.save({ channel: "threads", accountId: "1789", accessToken: "secret-token", expiresAt });
  return connections;
}

/** A stand-in for Threads: answers each step, and records what was sent. */
function threads(publish: { status?: number; body?: unknown; fail?: boolean } = {}) {
  const calls: Array<{ url: string; body: Record<string, string> }> = [];
  const waits: number[] = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: Object.fromEntries(new URLSearchParams(String(init?.body ?? ""))) });
    if (url.endsWith("/1789/threads")) return Response.json({ id: "container-1" });
    if (url.endsWith("/1789/threads_publish")) {
      if (publish.fail) throw new TypeError("fetch failed");
      return Response.json(publish.body ?? { id: "post-1" }, { status: publish.status ?? 200 });
    }
    return Response.json({ permalink: "https://www.threads.com/@hexxo/post/abc" });
  }) as typeof fetch;
  const wait = async (ms: number) => { waits.push(ms); };
  return { fetchFn, calls, waits, wait };
}

test("an approved post is prepared, published after Meta's wait, and comes back with its live link", async () => {
  const t = threads();
  const sent = await threadsSender(await connected(), t.fetchFn, t.wait, () => NOW)(await threadsPost(), signal);

  assert.deepEqual(sent, { externalUrl: "https://www.threads.com/@hexxo/post/abc" });
  assert.deepEqual(t.calls[0]!.body, {
    media_type: "TEXT", text: "New drops this week\n\n#sneakers\n\nhttps://hexxo.store/?utm_source=threads", access_token: "secret-token",
  });
  assert.doesNotMatch(t.calls[0]!.url, /secret-token/); // the token goes in the body, not the address
  assert.deepEqual(t.waits, [PUBLISH_WAIT_MS]);
  assert.deepEqual(t.calls[1]!.body, { creation_id: "container-1", access_token: "secret-token" });
});

test("not connected, access run out, or too long: it comes to you before anything is sent", async () => {
  const t = threads();
  const send = (connections: MemoryConnectionStore) => threadsSender(connections, t.fetchFn, t.wait, () => NOW);

  await assert.rejects(send(new MemoryConnectionStore())(await threadsPost(), signal), (e) => e instanceof PostByHand && /isn't connected/.test(e.message));
  await assert.rejects(send(await connected("2026-12-01T00:00:00.000Z"))(await threadsPost(), signal), PostByHand);
  await assert.rejects(send(await connected())(await threadsPost("x".repeat(480)), signal),
    (e) => e instanceof PostByHand && /This post is \d+ characters with its hashtags and link; Threads allows 500/.test(e.message));
  assert.equal(t.calls.length, 0);
});

test("a clear no from Threads when publishing fails the post, with Threads' reason", async () => {
  const t = threads({ status: 400, body: { error: { message: "The media is not ready to be published" } } });
  await assert.rejects(threadsSender(await connected(), t.fetchFn, t.wait, () => NOW)(await threadsPost(), signal),
    (e) => e instanceof SendRefused && e.message === "Threads didn't publish it: The media is not ready to be published");
});

test("no answer while publishing is a 'not sure', never a clear no, so it can't be retried into a double post", async () => {
  for (const publish of [{ fail: true }, { status: 503, body: {} }]) {
    const t = threads(publish);
    await assert.rejects(threadsSender(await connected(), t.fetchFn, t.wait, () => NOW)(await threadsPost(), signal),
      (e) => !(e instanceof SendRefused));
  }
});

test("once published, a failed link lookup still counts as posted", async () => {
  const t = threads();
  const lookupFails = (async (input: string | URL, init?: RequestInit) =>
    String(input).includes("fields=permalink") ? new Response("", { status: 500 }) : t.fetchFn(input, init)) as typeof fetch;
  const sent = await threadsSender(await connected(), lookupFails, t.wait, () => NOW)(await threadsPost(), signal);
  assert.deepEqual(sent, { externalUrl: "https://www.threads.com/" });
});

test("real posting goes to the network's own poster, and posts for a network without one come to you, never pretend-posted", async () => {
  const item: QueueItem = await threadsPost();
  const send = realSender({ threads: async () => ({ externalUrl: "https://www.threads.com/@hexxo/post/abc" }) });
  assert.deepEqual(await send(item, signal), { externalUrl: "https://www.threads.com/@hexxo/post/abc" });
  await assert.rejects(send({ ...item, channel: "instagram" }, signal), (e) => e instanceof PostByHand && /isn't on/.test(e.message));
});
