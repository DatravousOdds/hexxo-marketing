import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { tick, startScheduler, TICK_MS, STUCK_MS } from "../src/publish/scheduler.js";
import { LATE_GRACE_MS } from "../src/publish/gate.js";
import type { Sender } from "../src/publish/senders.js";

// You approve before the slot, whatever day the tests run: the gate also looks at when you said yes.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T12:00:00Z") });

const NOW = new Date("2026-12-01T15:00:00Z");
const ok: Sender = async () => ({ externalUrl: "https://www.instagram.com/p/abc123/" });

async function approved(store: MemoryQueueStore, scheduledFor: string, channel = "instagram") {
  const item = await store.addDraft({
    weekOf: "2026-11-29", agent: "social", channel, scheduledFor,
    content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027", picture: { layout: "statement", theme: "red", headline: "0% fees in 2027" } },
  });
  return store.transition(item.id, "approved", "owner");
}

test("sends posts that are due and leaves later ones alone", async () => {
  const store = new MemoryQueueStore();
  const due = await approved(store, "2026-12-01T15:00:00Z");
  const later = await approved(store, "2026-12-01T15:01:00Z");

  await tick(store, () => NOW, ok);

  assert.equal((await store.get(due.id))?.status, "posted");
  assert.equal((await store.get(later.id))?.status, "approved");
});

test("a post you make yourself gets 'post this now', and nothing is sent", async () => {
  const store = new MemoryQueueStore();
  const item = await approved(store, "2026-12-01T15:00:00Z", "tiktok");
  const send = mock.fn(ok);

  await tick(store, () => NOW, send);

  assert.equal((await store.get(item.id))?.status, "handed_off");
  assert.equal(send.mock.callCount(), 0);
});

test("one broken post doesn't stop the rest", async (t) => {
  class OneBroken extends MemoryQueueStore {
    brokenId = "";
    override async transition(...args: Parameters<MemoryQueueStore["transition"]>) {
      if (args[0] === this.brokenId && args[1] === "publishing") throw new Error("database down");
      return super.transition(...args);
    }
  }
  t.mock.method(console, "error", () => {});
  const store = new OneBroken();
  store.brokenId = (await approved(store, "2026-12-01T14:58:00Z")).id; // first in line
  const fine = await approved(store, "2026-12-01T14:59:00Z");

  await tick(store, () => NOW, ok);

  assert.equal((await store.get(fine.id))?.status, "posted");
});

test("the timer keeps running after a run fails", async (t) => {
  class DbDown extends MemoryQueueStore {
    runs = 0;
    override async list(): Promise<never> {
      this.runs++;
      throw new Error("database down");
    }
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "error", () => {});
  const settle = () => new Promise((r) => setImmediate(r));
  const store = new DbDown();

  startScheduler(store, ok);
  await settle();
  t.mock.timers.tick(TICK_MS);
  await settle();

  assert.equal(store.runs, 2);
});

test("a post stuck on 'sending' for over 10 minutes comes back to you to check", async () => {
  const store = new MemoryQueueStore();
  const { id } = await approved(store, "2026-12-01T15:00:00Z");
  const sending = await store.transition(id, "publishing", "system"); // then the server "dies"
  const after = (ms: number) => new Date(Date.parse(sending.updatedAt) + ms);

  await tick(store, () => after(STUCK_MS), ok);
  assert.equal((await store.get(id))?.status, "publishing"); // exactly 10 minutes: still waiting

  await tick(store, () => after(STUCK_MS + 1), ok);
  const back = await store.get(id);
  assert.equal(back?.status, "handed_off");
  assert.match(back?.lastError ?? "", /Mark posted/);
});

test("each post is checked against the time it actually goes out", async () => {
  const store = new MemoryQueueStore();
  const first = await approved(store, "2026-12-01T14:59:00Z");
  const second = await approved(store, "2026-12-01T14:59:30Z");
  let now = NOW;
  const slowRun: Sender = async () => {
    now = new Date(now.getTime() + 16 * 60_000); // time passes during a long run
    return { externalUrl: "https://www.instagram.com/p/abc123/" };
  };

  await tick(store, () => now, slowRun);

  assert.equal((await store.get(first.id))?.status, "posted");
  assert.equal((await store.get(second.id))?.status, "pending"); // 16.5 minutes late by its turn
});

test("a post you never approved expires once its window has closed", async () => {
  const store = new MemoryQueueStore();
  const { id } = await store.addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "x", scheduledFor: "2026-12-01T15:00:00Z",
    content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027" },
  });
  const at = (ms: number) => () => new Date(Date.parse("2026-12-01T15:00:00Z") + ms);

  await tick(store, at(LATE_GRACE_MS), ok);
  assert.equal((await store.get(id))?.status, "pending"); // the gate could still send it, so you can still approve

  await tick(store, at(LATE_GRACE_MS + 1), ok);
  const expired = await store.get(id);
  assert.equal(expired?.status, "expired");
  assert.match(expired?.lastError ?? "", /posting time passed/);
});

test("a post waiting on a redraft expires too", async () => {
  const store = new MemoryQueueStore();
  const { id } = await store.addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "x", scheduledFor: "2026-12-01T15:00:00Z",
    content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027" },
  });
  await store.transition(id, "revising", "owner", { note: "Make it shorter" });

  await tick(store, () => new Date(Date.parse("2026-12-01T15:00:00Z") + LATE_GRACE_MS + 1), ok);

  assert.equal((await store.get(id))?.status, "expired");
});

test("an approved post that missed its time comes back and expires in the same run, unsent", async () => {
  const store = new MemoryQueueStore();
  const item = await approved(store, "2026-12-01T15:00:00Z");
  const send = mock.fn(ok);

  await tick(store, () => new Date(Date.parse("2026-12-01T15:00:00Z") + LATE_GRACE_MS + 1), send);

  assert.equal(send.mock.callCount(), 0);
  assert.equal((await store.get(item.id))?.status, "expired");
  assert.deepEqual((await store.audit(item.id)).map((e) => e.action), ["pending->approved", "approved->pending", "pending->expired"]);
});

test("at its time, an approved Threads post goes out by itself and an X post comes to you", async () => {
  const store = new MemoryQueueStore();
  const onX = await approved(store, "2026-12-01T15:00:00Z", "x");
  const onThreads = await approved(store, "2026-12-01T15:00:00Z", "threads");
  const send = mock.fn(ok);

  await tick(store, () => NOW, send);

  assert.deepEqual(send.mock.calls.map((c) => c.arguments[0].id), [onThreads.id]);
  assert.equal((await store.get(onThreads.id))?.status, "posted");
  assert.equal((await store.get(onX.id))?.status, "handed_off");
});
