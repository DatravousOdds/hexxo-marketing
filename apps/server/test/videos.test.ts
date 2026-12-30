import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Business } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { draftVideoWeek } from "../src/agents/videos.js";

// Fixed here, not read from business.json, so changing the real settings can't break these tests.
const hexxo: Business = {
  name: "Hexxo", website: "https://hexxo.store", timezone: "America/Chicago", postTime: "12:00",
  weeklyPosts: [{ day: "Monday", channel: "x" }],
};

const script = (slot: number, changes = {}) => ({
  slot, hook: `Hook ${slot}`, shots: ["Close-up of the tag", "Stitching"], onScreenText: ["Step 1"],
  caption: `Video ${slot}`, hashtags: ["sneakertok"], ...changes,
});

// A stand-in for Claude: returns the scripts we give it and records the request.
function fakeClaude(scripts = [script(1), script(2)]) {
  const requests: any[] = [];
  const client = {
    beta: { messages: { parse: async (req: any) => {
      requests.push(req);
      return { stop_reason: "end_turn", parsed_output: { scripts }, usage: { input_tokens: 1, output_tokens: 1 } };
    } } },
  } as unknown as Anthropic;
  return { client, requests };
}

test("saves two pending TikTok scripts, Tuesday and Friday at 7pm, with no video needed", async () => {
  const { client, requests } = fakeClaude();
  const { saved, skipped } = await draftVideoWeek(new MemoryQueueStore(), client, "2026-11-29", hexxo);

  assert.deepEqual(skipped, []);
  assert.deepEqual(saved.map((i) => [i.agent, i.channel, i.status, i.scheduledFor, i.media.length]), [
    ["video", "tiktok", "pending", "2026-12-01T19:00:00-06:00", 0],
    ["video", "tiktok", "pending", "2026-12-04T19:00:00-06:00", 0],
  ]);
  assert.deepEqual(saved[0]!.content, {
    kind: "clip", hook: "Hook 1", shots: ["Close-up of the tag", "Stitching"], onScreenText: ["Step 1"],
    caption: "Video 1", hashtags: ["#sneakertok"], aiGenerated: false,
  });
  assert.match(requests[0].messages[0].content, /- Slot 1: Tuesday, 2026-12-01\n- Slot 2: Friday, 2026-12-04/);
});

test("a script that breaks the rules is skipped; the other is saved", async () => {
  const { client } = fakeClaude([script(1, { hashtags: ["#sneaker tok"] }), script(2)]);
  const { saved, skipped } = await draftVideoWeek(new MemoryQueueStore(), client, "2026-11-29", hexxo);
  assert.equal(saved.length, 1);
  assert.match(skipped[0]!, /^Tuesday's video:/);
});

test("won't draft the same week twice, until the first scripts are rejected", async () => {
  const store = new MemoryQueueStore();
  const { saved } = await draftVideoWeek(store, fakeClaude().client, "2026-11-29", hexxo);
  await assert.rejects(draftVideoWeek(store, fakeClaude().client, "2026-11-29", hexxo), /already has 2 video drafts/);

  for (const item of saved) await store.transition(item.id, "rejected", "owner", { note: "Not these" });
  assert.equal((await draftVideoWeek(store, fakeClaude().client, "2026-11-29", hexxo)).saved.length, 2);
});
