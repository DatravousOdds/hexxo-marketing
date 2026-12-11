import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { fingerprintOf } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { publishItem, SEND_TIMEOUT_MS } from "../src/publish/publishItem.js";
import { LATE_GRACE_MS } from "../src/publish/gate.js";
import { PostByHand, SendRefused, type Sender } from "../src/publish/senders.js";

// You approve before the slot, whatever day the tests run: the gate also looks at when you said yes.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T12:00:00Z") });

const SLOT = "2026-12-01T09:00:00-06:00";
const slot = new Date(SLOT);
const URL = "https://www.instagram.com/p/abc123/";

async function approvedIn(store: MemoryQueueStore) {
  const item = await store.addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "instagram", scheduledFor: SLOT,
    content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027", picture: { layout: "statement", theme: "red", headline: "0% fees in 2027" } },
  });
  return store.transition(item.id, "approved", "owner");
}

test("posts at its slot, marking it 'sending' before the network call", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  let statusDuringSend: string | undefined;
  const send: Sender = async () => {
    statusDuringSend = (await store.get(id))?.status;
    return { externalUrl: URL };
  };

  const done = await publishItem(store, id, slot, send);

  assert.equal(statusDuringSend, "publishing");
  assert.equal(done?.status, "posted");
  assert.equal(done?.externalUrl, URL);
  assert.equal(done?.postedAt !== null, true);
});

test("a clear refusal marks it failed and saves the message", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  const done = await publishItem(store, id, slot, async () => { throw new SendRefused("Instagram said no"); });
  assert.equal(done?.status, "failed");
  assert.equal(done?.lastError, "Instagram said no");
});

test("a post the app can't make for you comes to you, with the reason", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  const done = await publishItem(store, id, slot, async () => { throw new PostByHand("Threads isn't connected."); });
  assert.equal(done?.status, "handed_off");
  assert.equal(done?.lastError, "Threads isn't connected."); // nothing was sent, so no "not sure this went out"
});

test("Retry hours after the slot still posts it", async (t) => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  await publishItem(store, id, slot, async () => { throw new SendRefused("Threads is down"); });

  const later = new Date(slot.getTime() + 5 * 60 * 60_000);
  mock.timers.setTime(later.getTime());
  t.after(() => mock.timers.setTime(Date.parse("2026-11-30T12:00:00Z")));
  await store.transition(id, "approved", "owner"); // Retry
  assert.equal((await publishItem(store, id, later, async () => ({ externalUrl: URL })))?.status, "posted");
});

test("an unclear error comes to you to check, never 'failed' with its Retry", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  const done = await publishItem(store, id, slot, async () => { throw new Error("connection reset"); });
  assert.equal(done?.status, "handed_off");
  assert.match(done?.lastError ?? "", /Not sure this went out \(connection reset\)/);
});

// The 5-second limit makes a broken time limit fail here instead of hanging the run.
test("a network that never answers comes to you to check after the time limit", { timeout: 5_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  let started!: () => void;
  const sendStarted = new Promise<void>((resolve) => (started = resolve));
  let signal: AbortSignal | undefined;
  const hangs: Sender = (_item, s) => { signal = s; started(); return new Promise(() => {}); };

  const result = publishItem(store, id, slot, hangs);
  await sendStarted;
  t.mock.timers.tick(SEND_TIMEOUT_MS);

  assert.equal((await result)?.status, "handed_off");
  assert.equal(signal?.aborted, true); // the sender was told to cancel its request
});

test("a missed post goes back to you unsent, with its approval removed", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  const send = mock.fn<Sender>(async () => ({ externalUrl: URL }));

  const done = await publishItem(store, id, new Date(slot.getTime() + LATE_GRACE_MS + 1), send);

  assert.equal(send.mock.callCount(), 0);
  assert.equal(done?.status, "pending");
  assert.equal(done?.approvedFingerprint, null);
  assert.equal(done?.lastError, "Missed its posting time.");
});

test("too early: nothing is sent and nothing changes", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  const send = mock.fn<Sender>(async () => ({ externalUrl: URL }));

  assert.equal(await publishItem(store, id, new Date(slot.getTime() - 1), send), null);
  assert.equal(send.mock.callCount(), 0);
  assert.equal((await store.get(id))?.status, "approved");
});

test("if saving 'posted' fails, the post stays on 'sending', never 'failed'", async () => {
  class SaveFails extends MemoryQueueStore {
    override async transition(...args: Parameters<MemoryQueueStore["transition"]>) {
      if (args[1] === "posted") throw new Error("database down");
      return super.transition(...args);
    }
  }
  const store = new SaveFails();
  const { id } = await approvedIn(store);

  await assert.rejects(publishItem(store, id, slot, async () => ({ externalUrl: URL })));
  assert.equal((await store.get(id))?.status, "publishing");
});

test("a fixed redraft doesn't carry the old error", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approvedIn(store);
  await publishItem(store, id, new Date(slot.getTime() + LATE_GRACE_MS + 1), async () => ({ externalUrl: URL }));

  const revising = await store.transition(id, "revising", "owner", { note: "Move it to Friday" });
  assert.equal(revising.lastError, null);
});

test("won't start sending if a different version was approved after the check", async () => {
  // The read the gate checks is an older approved version; the live row holds a newer one.
  class StaleRead extends MemoryQueueStore {
    override async get(id: string) {
      const live = await super.get(id);
      if (!live) return null;
      const older = { ...live, content: { kind: "post" as const, caption: "The older approved version", hashtags: [] } };
      const fp = await fingerprintOf(older);
      return { ...older, fingerprint: fp, approvedFingerprint: fp };
    }
  }
  const store = new StaleRead();
  const { id } = await approvedIn(store);
  const send = mock.fn<Sender>(async () => ({ externalUrl: URL }));

  assert.equal(await publishItem(store, id, slot, send), null);
  assert.equal(send.mock.callCount(), 0);
  assert.equal((await store.list({ status: "approved" })).length, 1); // untouched, still approved
});
