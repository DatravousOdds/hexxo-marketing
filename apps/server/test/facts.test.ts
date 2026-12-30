import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Business } from "@hexxo/shared";
import { draftGuide } from "../src/agents/guides.js";
import { draftNewsletter } from "../src/agents/newsletter.js";
import { redraftWaiting } from "../src/agents/redraft.js";
import { briefFor, draftSocialWeek } from "../src/agents/social.js";
import { draftVideoWeek } from "../src/agents/videos.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { SupabaseQueueStore } from "../src/store/supabaseStore.js";

const about = { fact: "Acme sells sneakers.", lastDay: null };
const promo = { fact: "PROMO: 0% fees on your first $10K.", lastDay: "2026-12-31" };
const newStore = () => new MemoryQueueStore([about, promo]);
const acme: Business = {
  name: "Acme", website: "https://acme.test", timezone: "America/Chicago", postTime: "12:00", weeklyPosts: [{ day: "Monday", channel: "x" }],
};

// Records what Claude is told, then stops: these tests are only about the brief.
function recorder() {
  const told: string[] = [];
  const client = { beta: { messages: { parse: async (req: any) => { told.push(req.system); throw new Error("stop"); } } } } as unknown as Anthropic;
  return { client, told };
}

test("the brief carries the facts word for word, and a promotion's last day", async () => {
  const brief = await briefFor(newStore(), "2026-12-31"); // its last day still counts
  assert.match(brief, /- Acme sells sneakers\.\n/);
  assert.ok(brief.includes("- PROMO: 0% fees on your first $10K. (Last day: 2026-12-31."));
  assert.ok(!brief.includes("{{"));
});

test("a promotion is gone the day after it ends, and nothing else in the brief brings it up", async () => {
  const brief = await briefFor(newStore(), "2027-01-01");
  assert.match(brief, /Acme sells sneakers/);
  assert.doesNotMatch(brief, /PROMO|Founding Seller|0%/);
});

test("with no current facts, nothing is written and the reason says what to do", async () => {
  await assert.rejects(briefFor(new MemoryQueueStore([promo]), "2027-01-01"), /no current facts.*business_facts/);
});

test("every writer drops an ended promotion, going by the day its draft goes out", async () => {
  const listing = {
    id: "a", name: "Bred", brand: "", size: "", condition: "", price: 180, originalPrice: null, image: null,
    url: "https://acme.test/a", addedAt: "2026-12-30T10:00:00Z",
  };
  const writers = {
    posts: (c: Anthropic, week: string) => draftSocialWeek(newStore(), c, week, acme),
    videos: (c: Anthropic, week: string) => draftVideoWeek(newStore(), c, week, acme),
    guide: (c: Anthropic, week: string) => draftGuide(newStore(), c, week, acme),
    newsletter: (c: Anthropic, week: string) => draftNewsletter(newStore(), c, week, acme, { justDropped: [listing], belowRetail: [] }, "1 Main St"),
  };
  // The week of Dec 27: posts, videos and Thursday's newsletter start by Dec 31. The guide is Saturday, Jan 2.
  const expected = { posts: [true, false], videos: [true, false], guide: [false, false], newsletter: [true, false] };
  for (const [name, write] of Object.entries(writers)) {
    const { client, told } = recorder();
    await assert.rejects(write(client, "2026-12-27"), /stop/);
    await assert.rejects(write(client, "2027-01-03"), /stop/);
    assert.deepEqual(told.map((t) => t.includes("PROMO")), expected[name as keyof typeof expected], name);
  }
});

test("Edit goes by the day in the business's timezone, not UTC", async (t) => {
  t.mock.method(console, "error", () => {});
  // Both are already Jan 1 in UTC. In Fort Worth the first is still Dec 31.
  for (const [scheduledFor, hasPromo] of [["2027-01-01T01:00:00Z", true], ["2027-01-01T18:00:00Z", false]] as const) {
    const store = newStore();
    const { client, told } = recorder();
    const item = await store.addDraft({ weekOf: "2026-12-27", agent: "social", channel: "x", scheduledFor,
      content: { kind: "post", caption: "Hi", hashtags: [], link: "https://acme.test" } });
    await store.transition(item.id, "revising", "owner", { note: "Shorter" });
    await redraftWaiting(store, client, new Map());
    assert.deepEqual(told.map((s) => s.includes("PROMO")), [hasPromo], scheduledFor);
  }
});

test("facts are read from Supabase's business_facts, and a missing table is an error, not an empty list", async (t) => {
  const reply = { body: [{ fact: "Acme sells sneakers.", last_day: null }, { fact: "Sale", last_day: "2026-12-31" }] as unknown, status: 200 };
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any) => {
    asked.push(String(input?.url ?? input));
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "Content-Type": "application/json" } });
  });
  const store = new SupabaseQueueStore("https://db.test", "key");
  assert.deepEqual(await store.facts(), [{ fact: "Acme sells sneakers.", lastDay: null }, { fact: "Sale", lastDay: "2026-12-31" }]);
  assert.match(asked[0]!, /\/business_facts\?/);

  Object.assign(reply, { status: 404, body: { message: "Could not find the table 'public.business_facts'" } });
  await assert.rejects(store.facts(), /Supabase: Could not find the table/);
});
