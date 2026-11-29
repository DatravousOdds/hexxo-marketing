import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { toItem, toRow } from "../src/store/supabaseStore.js";

// The mapping is hand-written both ways, so a field missed on either side
// would silently come back empty from the database. This catches that.
test("every item field survives the trip to a database row and back", async () => {
  const store = new MemoryQueueStore();
  const draft = await store.addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "instagram", scheduledFor: "2026-12-01T09:00:00-06:00",
    content: { kind: "post", caption: "Founding Sellers pay 0% fees in 2027", hashtags: ["#sneakers"] },
    media: [{ position: 0, kind: "image", storagePath: "a.png", sha256: "a".repeat(64) }],
  });
  const approved = await store.transition(draft.id, "approved", "owner");
  const posted = { ...approved, status: "posted" as const, externalUrl: "https://example.com/p/1", postedAt: approved.updatedAt, lastError: "x", editNote: "y", rejectReason: "z" };

  assert.deepEqual(toItem(toRow(posted)), posted);
  assert.equal(Object.keys(toRow(posted)).length, Object.keys(posted).length);
});
