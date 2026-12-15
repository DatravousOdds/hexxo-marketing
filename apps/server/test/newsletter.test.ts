import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Business } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { draftNewsletter, newsletterWeek, withIntro } from "../src/agents/newsletter.js";
import type { Listing } from "../src/agents/storeListings.js";

// Fixed here, not read from business.json, so changing the real settings can't break these tests.
const hexxo: Business = {
  name: "Hexxo", website: "https://hexxo.store", timezone: "America/Chicago", postTime: "12:00",
  weeklyPosts: [{ day: "Monday", channel: "x" }],
};

// A stand-in for Claude: returns the words we give it and records the request.
function fakeClaude(words = { subject: "New this week", preheader: "Fresh pairs", intro: "Hey all.\n\nHere's what landed." }) {
  const requests: any[] = [];
  const client = {
    beta: { messages: { parse: async (req: any) => {
      requests.push(req);
      return { stop_reason: "end_turn", parsed_output: words, usage: { input_tokens: 1, output_tokens: 1 } };
    } } },
  } as unknown as Anthropic;
  return { client, requests };
}

const listing = (id: string, over: Partial<Listing> = {}): Listing => ({
  id, name: `Jordan 4 ${id}`, brand: "Jordan", size: "10", condition: "new", price: 180, originalPrice: null,
  image: `https://img/${id}.jpg`, url: `https://hexxo.store/shop/product.html?id=${id}`, addedAt: "2026-12-01T10:00:00Z", ...over,
});

test("the newsletter's week is the one with the next Thursday, in the business's timezone", () => {
  const week = (iso: string) => newsletterWeek(new Date(iso), "America/Chicago");
  assert.equal(week("2026-12-02T15:00:00Z"), "2026-11-29"); // Wednesday morning: tomorrow's
  assert.equal(week("2026-12-03T04:00:00Z"), "2026-11-29"); // still Wednesday night in Fort Worth
  assert.equal(week("2026-11-29T18:00:00Z"), "2026-11-29"); // Sunday: this Thursday
  assert.equal(week("2026-12-03T15:00:00Z"), "2026-12-06"); // Thursday: today's is going out, so next week's
});

test("saves one pending email for Thursday 10am: Claude's words, the store's products", async () => {
  const { client, requests } = fakeClaude();
  const result = await draftNewsletter(new MemoryQueueStore(), client, "2026-11-29", hexxo, {
    justDropped: [listing("bred")],
    belowRetail: [listing("lou", { name: "Louis Orlato", brand: "Christian Louboutin", price: 260, originalPrice: 1000 })],
  });

  const item = result!.item;
  assert.deepEqual([item.agent, item.channel, item.status, item.scheduledFor], ["email", "email", "pending", "2026-12-03T10:00:00-06:00"]);
  assert.ok(item.content.kind === "email");
  assert.deepEqual([item.content.subject, item.content.preheader, item.content.segment], ["New this week", "Fresh pairs", "newsletter"]);
  assert.match(item.content.text, /^Hey all\.\n\nHere's what landed\.\n\nJUST DROPPED\n\nJordan 4 bred\nSize 10 · new · \$180\n/);
  assert.match(item.content.text, /Christian Louboutin Louis Orlato\nSize 10 · new · \$260 \(retail \$1,000\)/);
  assert.match(item.content.text, /product\.html\?id=bred&utm_source=newsletter&utm_medium=email&utm_campaign=week-2026-11-29/);
  assert.match(item.content.html, /<img src="https:\/\/img\/bred\.jpg"/);
  // Every newsletter ends with Resend's unsubscribe link, so you see it before you approve.
  assert.match(item.content.html, /<a href="\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}">Unsubscribe<\/a><\/p>$/);
  assert.match(item.content.text, /\n\nUnsubscribe: \{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}$/);
  // Edit rewrites only the opening words, so the link must survive it too, or the sender hands it back.
  const edited = withIntro(item.content, "New opening words.");
  assert.match(edited.html, /^<p>New opening words\.<\/p>[\s\S]*<a href="\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}">Unsubscribe<\/a><\/p>$/);
  assert.match(edited.text, /^New opening words\.[\s\S]*\n\nUnsubscribe: \{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}$/);
  assert.match(requests[0].messages[0].content, /Just dropped:\n- Jordan 4 bred: Size 10 · new · \$180/);
});

test("nothing listed this week: no newsletter, and no Claude call to pay for", async () => {
  const { client, requests } = fakeClaude();
  const store = new MemoryQueueStore();
  const result = await draftNewsletter(store, client, "2026-11-29", hexxo, {
    justDropped: [], belowRetail: [listing("old-deal", { price: 50, originalPrice: 100 })],
  });
  assert.equal(result, null);
  assert.equal(requests.length, 0);
  assert.deepEqual(await store.list(), []);
});

test("one newsletter a week: a second draft is refused until the first is rejected", async () => {
  const store = new MemoryQueueStore();
  const week = { justDropped: [listing("bred")], belowRetail: [] };
  const first = await draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week);
  await assert.rejects(draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week), /already has a newsletter/);

  await store.transition(first!.item.id, "rejected", "owner", { note: "not this one" });
  assert.ok(await draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week));
});

test("a seller-typed name can't add HTML to the email, and only https photos are shown", async () => {
  const sneaky = listing("x", { name: `<a href="https://evil.test">Free</a>`, image: "javascript:alert(1)" });
  const result = await draftNewsletter(new MemoryQueueStore(), fakeClaude().client, "2026-11-29", hexxo, {
    justDropped: [sneaky], belowRetail: [],
  });
  const { html } = result!.item.content as { html: string };
  assert.doesNotMatch(html, /evil\.test">|<img/);
  assert.match(html, /&#60;a href=&#34;https:\/\/evil\.test&#34;&#62;Free/);
});
