import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { checkGate, LATE_GRACE_MS } from "../src/publish/gate.js";

// You approve before the slot, whatever day the tests run: the gate also looks at when you said yes.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T12:00:00Z") });

// A -06:00 slot on purpose: comparing it to the clock as text, instead of as
// a moment in time, gets the "too early" test wrong.
const SLOT = "2026-12-01T09:00:00-06:00";
const slot = new Date(SLOT);
const at = (offsetMs: number) => new Date(slot.getTime() + offsetMs);

// Media listed out of position order on purpose: the gate must order them the
// same way addDraft does, or every untouched post would look edited.
const draft = (channel = "instagram") => ({
  weekOf: "2026-11-29", agent: "social", channel, scheduledFor: SLOT,
  content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027", hashtags: ["#sneakers"] },
  media: [
    { position: 1, kind: "image", storagePath: "b.png", sha256: "b".repeat(64) },
    { position: 0, kind: "image", storagePath: "a.png", sha256: "a".repeat(64) },
  ],
});

async function approvedItem(channel?: string) {
  const store = new MemoryQueueStore();
  const item = await store.addDraft(draft(channel));
  return store.transition(item.id, "approved", "owner");
}

const blocked = (reason: string) => ({ ok: false, reason });

test("passes an untouched approved post at its slot", async () => {
  assert.deepEqual(await checkGate(await approvedItem(), slot), { ok: true });
});

test("still passes at the very end of the grace window", async () => {
  assert.deepEqual(await checkGate(await approvedItem(), at(LATE_GRACE_MS)), { ok: true });
});

test("blocks a post you haven't approved", async () => {
  const item = await new MemoryQueueStore().addDraft(draft());
  assert.deepEqual(await checkGate(item, slot), blocked("not_approved"));
});

test("blocks when the caption changed after approval", async () => {
  const item = await approvedItem();
  // item.fingerprint is left stale on purpose: the gate must re-hash, not trust it.
  item.content = { kind: "post", caption: "Edited after approval", hashtags: ["#sneakers"] };
  assert.deepEqual(await checkGate(item, slot), blocked("changed_since_approval"));
});

test("blocks when an image was swapped after approval", async () => {
  const item = await approvedItem();
  item.media = item.media.map((m) => (m.position === 0 ? { ...m, sha256: "c".repeat(64) } : m));
  assert.deepEqual(await checkGate(item, slot), blocked("changed_since_approval"));
});

test("blocks when the post time moved after approval", async () => {
  const item = await approvedItem();
  item.scheduledFor = "2026-12-02T09:00:00-06:00";
  assert.deepEqual(await checkGate(item, new Date(item.scheduledFor)), blocked("changed_since_approval"));
});

test("blocks an 'approved' item with no record of what was approved", async () => {
  const item = await approvedItem();
  item.approvedFingerprint = null; // a bad row must block, never pass
  assert.equal((await checkGate(item, slot)).ok, false);
});

test("never auto-posts to a channel you post yourself", async () => {
  assert.deepEqual(await checkGate(await approvedItem("tiktok"), slot), blocked("handoff_channel"));
});

test("a late Retry gets its own window, counted from when you pressed it", async () => {
  const item = await approvedItem();
  const retriedAt = at(5 * 60 * 60_000); // five hours after the slot
  item.approvedAt = retriedAt.toISOString();
  assert.deepEqual(await checkGate(item, new Date(retriedAt.getTime() + LATE_GRACE_MS)), { ok: true });
  assert.deepEqual(await checkGate(item, new Date(retriedAt.getTime() + LATE_GRACE_MS + 1)), blocked("missed_slot"));
});

test("blocks one millisecond before the slot", async () => {
  assert.deepEqual(await checkGate(await approvedItem(), at(-1)), blocked("too_early"));
});

test("holds a post one millisecond past the grace window", async () => {
  assert.deepEqual(await checkGate(await approvedItem(), at(LATE_GRACE_MS + 1)), blocked("missed_slot"));
});

async function approve(input: object) {
  const store = new MemoryQueueStore();
  const item = await store.addDraft({ weekOf: "2026-11-29", scheduledFor: SLOT, ...input });
  return store.transition(item.id, "approved", "owner");
}

test("never auto-sends a DM, even on a channel that posts automatically", async () => {
  const dm = await approve({
    agent: "community", channel: "x",
    content: { kind: "outreach", to: "@sneakerhead", body: "Want early access to Hexxo?" },
  });
  assert.deepEqual(await checkGate(dm, slot), blocked("handoff_channel"));
});

test("never auto-runs an ad, because ads spend money", async () => {
  const ad = await approve({
    agent: "ads", channel: "instagram",
    content: { kind: "ad_proposal", sourceItemId: crypto.randomUUID(), budgetCents: 5000, durationDays: 3, expectedResult: "20 new sellers" },
  });
  assert.deepEqual(await checkGate(ad, slot), blocked("handoff_channel"));
});
