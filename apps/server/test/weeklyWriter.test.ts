import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { weekToDraft } from "../src/agents/weeklyWriter.js";

const FORT_WORTH = "America/Chicago";
const sundayNoon = new Date("2026-11-29T18:00:00Z"); // noon Sunday in Fort Worth

const addPost = (store: MemoryQueueStore, agent: "social" | "email" = "social") =>
  store.addDraft({
    weekOf: "2026-11-29", agent, channel: "x", scheduledFor: "2026-11-30T12:00:00-06:00",
    content: { kind: "post", caption: "Hi", hashtags: [], link: "https://hexxo.store" },
  });

test("on Sunday in Fort Worth, with nothing written yet, it writes that week", async () => {
  assert.equal(await weekToDraft(new MemoryQueueStore(), sundayNoon, FORT_WORTH), "2026-11-29");
});

test("any other day it waits, even when UTC already says Sunday", async () => {
  const store = new MemoryQueueStore();
  assert.equal(await weekToDraft(store, new Date("2026-11-29T05:00:00Z"), FORT_WORTH), null); // 11pm Saturday in Fort Worth
  assert.equal(await weekToDraft(store, new Date("2026-11-30T18:00:00Z"), FORT_WORTH), null); // Monday
});

test("a week with social posts isn't written again, even if you rejected them", async () => {
  const store = new MemoryQueueStore();
  const post = await addPost(store);
  await store.transition(post.id, "rejected", "owner", { note: "Not our voice" });
  assert.equal(await weekToDraft(store, sundayNoon, FORT_WORTH), null);
});

test("another agent's post that week doesn't stop the social posts", async () => {
  const store = new MemoryQueueStore();
  await addPost(store, "email");
  assert.equal(await weekToDraft(store, sundayNoon, FORT_WORTH), "2026-11-29");
});
