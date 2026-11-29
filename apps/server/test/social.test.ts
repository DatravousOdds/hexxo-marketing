import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { draftSocialWeek, nextSunday, noonCentral } from "../src/agents/social.js";

// A stand-in for Claude: returns the posts we give it and records the request.
function fakeClaude(posts: Array<{ slot: number; caption: string; hashtags: string[] }>) {
  const requests: any[] = [];
  const client = {
    beta: { messages: { parse: async (req: any) => {
      requests.push(req);
      return { stop_reason: "end_turn", parsed_output: { posts }, usage: { input_tokens: 1, output_tokens: 1 } };
    } } },
  } as unknown as Anthropic;
  return { client, requests };
}
const fivePosts = [1, 2, 3, 4, 5].map((slot) => ({ slot, caption: `Post ${slot}`, hashtags: ["#sneakers"] }));

test("noon in Fort Worth uses the right offset in winter and summer", () => {
  assert.equal(noonCentral("2026-12-01"), "2026-12-01T12:00:00-06:00");
  assert.equal(noonCentral("2027-07-01"), "2027-07-01T12:00:00-05:00");
});

test("the batch's Sunday is counted in Fort Worth time", () => {
  assert.equal(nextSunday(new Date("2026-11-28T18:00:00Z")), "2026-11-29"); // Saturday
  assert.equal(nextSunday(new Date("2026-11-29T18:00:00Z")), "2026-11-29"); // Sunday itself
  assert.equal(nextSunday(new Date("2026-11-30T03:00:00Z")), "2026-11-29"); // still Sunday night in Fort Worth
});

test("saves five pending drafts, Monday to Friday at noon, alternating X and Threads", async () => {
  const store = new MemoryQueueStore();
  const { client, requests } = fakeClaude(fivePosts);

  const { saved, skipped } = await draftSocialWeek(store, client, "2026-11-29");

  assert.deepEqual(skipped, []);
  assert.deepEqual(saved.map((i) => [i.channel, i.scheduledFor, i.status, i.agent]), [
    ["x", "2026-11-30T12:00:00-06:00", "pending", "social"],
    ["threads", "2026-12-01T12:00:00-06:00", "pending", "social"],
    ["x", "2026-12-02T12:00:00-06:00", "pending", "social"],
    ["threads", "2026-12-03T12:00:00-06:00", "pending", "social"],
    ["x", "2026-12-04T12:00:00-06:00", "pending", "social"],
  ]);
  assert.match(String((saved[0]!.content as { link?: string }).link), /utm_source=x&utm_medium=social&utm_campaign=week-2026-11-29/);
  assert.equal(requests[0].model, "claude-opus-5-5");
  assert.equal(requests[0].fallbacks, "default");
});

test("a post that breaks the rules is skipped; the rest are saved", async () => {
  const store = new MemoryQueueStore();
  const tooLong = { slot: 1, caption: "x".repeat(281), hashtags: [] }; // over X's 280
  const { client } = fakeClaude([tooLong, ...fivePosts.slice(1)]);

  const { saved, skipped } = await draftSocialWeek(store, client, "2026-11-29");

  assert.equal(saved.length, 4);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0]!, /Slot 1:.*280/);
});

test("won't draft the same week twice, until the first batch is rejected", async () => {
  const store = new MemoryQueueStore();
  const { saved } = await draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29");

  await assert.rejects(draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29"), /already has 5 social drafts/);

  for (const item of saved) await store.transition(item.id, "rejected", "owner");
  assert.equal((await draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29")).saved.length, 5);
});

test("hashtags Claude writes without a # are saved with one", async () => {
  const store = new MemoryQueueStore();
  const bare = fivePosts.map((p) => ({ ...p, hashtags: ["sneakers", "#resell"] }));

  const { saved } = await draftSocialWeek(store, fakeClaude(bare).client, "2026-11-29");

  assert.deepEqual((saved[0]!.content as { hashtags: string[] }).hashtags, ["#sneakers", "#resell"]);
});
