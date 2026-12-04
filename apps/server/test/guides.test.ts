import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Business } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { SupabaseQueueStore } from "../src/store/supabaseStore.js";
import { draftGuide } from "../src/agents/guides.js";
import { problemText } from "../src/agents/weeklyWriter.js";

// Fixed here, not read from business.json, so changing the real settings can't break these tests.
const hexxo: Business = {
  name: "Hexxo", website: "https://hexxo.store", timezone: "America/Chicago", postTime: "12:00",
  weeklyPosts: [{ day: "Monday", channel: "x" }],
};
const guide = (changes = {}) => ({
  slug: "where-to-sell-sneakers-dfw", title: "Where to sell sneakers in DFW", metaDescription: "Your options, compared.",
  intro: "You have three good options.", sections: [{ heading: "Sell online", paragraphs: ["Take clear photos."], bullets: ["Heel", "Size tag"] }], ...changes,
});

// A stand-in for Claude: returns the guide we give it and records the request.
function fakeClaude(words = guide()) {
  const asked: string[] = [];
  const client = { beta: { messages: { parse: async (req: any) => {
    asked.push(req.messages[0].content);
    return { stop_reason: "end_turn", parsed_output: words };
  } } } } as unknown as Anthropic;
  return { client, asked };
}

test("saves one guide to review, due Saturday at 10am, built into a page", async () => {
  const item = await draftGuide(new MemoryQueueStore(), fakeClaude().client, "2026-12-06", hexxo);
  assert.deepEqual([item.agent, item.channel, item.status, item.scheduledFor], ["seo_geo", "site", "pending", "2026-12-12T10:00:00-06:00"]);
  assert.deepEqual(item.content, {
    kind: "page", path: "/guides/where-to-sell-sneakers-dfw", title: "Where to sell sneakers in DFW", metaDescription: "Your options, compared.",
    html: "<p>You have three good options.</p>\n<h2>Sell online</h2>\n<p>Take clear photos.</p>\n<ul><li>Heel</li><li>Size tag</li></ul>",
  });
});

test("nothing Claude writes can act as HTML, and any slug becomes a clean address", async () => {
  const words = guide({ slug: " Fake Jordans? <b>", intro: "<script>alert(1)</script>", sections: [{ heading: "<img>", paragraphs: ["<a href=x>"], bullets: ["<b>"] }] });
  const { content } = await draftGuide(new MemoryQueueStore(), fakeClaude(words).client, "2026-12-06", hexxo);
  assert.ok(content.kind === "page");
  assert.equal(content.path, "/guides/fake-jordans-b");
  assert.doesNotMatch(content.html, /<(script|img|a|b)\b/);
});

test("it's told which guides are taken: written or turned down, but not one that expired unread", async () => {
  const store = new MemoryQueueStore();
  const write = (title: string) => draftGuide(store, fakeClaude(guide({ slug: title, title })).client, "2026-12-06", hexxo);
  await write("Waiting");
  await store.transition((await write("Turned down")).id, "rejected", "owner");
  await store.transition((await write("Ran out of time")).id, "expired", "system");

  const { client, asked } = fakeClaude();
  await draftGuide(store, client, "2026-12-13", hexxo);
  assert.match(asked[0]!, /owner\):\n- Waiting\n- Turned down\n\n/);
});

test("a guide at an address that's taken or empty is refused, and so is one that's too long, in plain words", async () => {
  const store = new MemoryQueueStore();
  await draftGuide(store, fakeClaude().client, "2026-12-06", hexxo);
  await assert.rejects(draftGuide(store, fakeClaude().client, "2026-12-13", hexxo), /where-to-sell-sneakers-dfw, is empty or already taken/);
  await assert.rejects(draftGuide(store, fakeClaude(guide({ slug: "???" })).client, "2026-12-13", hexxo), /empty or already taken/);

  const tooLong = await draftGuide(store, fakeClaude(guide({ slug: "b", title: "x".repeat(71) })).client, "2026-12-13", hexxo).catch(problemText);
  assert.match(String(tooLong), /^✖ Too big.*content\.title/s);
  assert.equal((await store.list()).length, 1);
});

test("in Supabase, the list of guides asks only for pages", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown) => { urls.push(String(url)); return Response.json([]); });
  await new SupabaseQueueStore("http://supabase.test", "key").list({ kind: "page" });
  assert.match(urls[0]!, /[?&]kind=eq\.page(&|$)/);
});
