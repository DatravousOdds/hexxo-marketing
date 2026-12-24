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

const ADDRESS = "Hexxo & Co, 1 Main St";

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
  }, ADDRESS);

  const item = result!.item;
  assert.deepEqual([item.agent, item.channel, item.status, item.scheduledFor], ["email", "email", "pending", "2026-12-03T10:00:00-06:00"]);
  assert.ok(item.content.kind === "email");
  assert.deepEqual([item.content.subject, item.content.preheader, item.content.segment], ["New this week", "Fresh pairs", "newsletter"]);
  assert.match(item.content.text, /^Hey all\.\n\nHere's what landed\.\n\nJUST DROPPED\n\nJordan 4 bred\nSize 10 · new · \$180\n/);
  assert.match(item.content.text, /Christian Louboutin Louis Orlato\nSize 10 · new · \$260 \(retail \$1,000\)/);
  assert.match(item.content.text, /product\.html\?id=bred&utm_source=newsletter&utm_medium=email&utm_campaign=week-2026-11-29/);
  assert.match(item.content.html, /<img src="https:\/\/img\/bred\.jpg"/);
  assert.match(item.content.html, /\$260 <span[^>]*>\$1,000<\/span> <span[^>]*>74% OFF</);
  // Every newsletter carries your address and Resend's unsubscribe link, so you see them before you approve.
  assert.match(item.content.html, /Hexxo &#38; Co, 1 Main St[\s\S]*<a href="\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}"[^>]*>Unsubscribe<\/a>/);
  assert.match(item.content.text, /\n\nHexxo & Co, 1 Main St\n\nUnsubscribe: \{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}$/);
  // Edit rewrites only the opening words and the inbox preview line: put the old ones back and it's the same email.
  const edited = withIntro({ ...item.content, preheader: "New <preview>" }, "New opening words.");
  assert.match(edited.html, />New opening words\.<\/p>/);
  assert.match(edited.html, /New &#60;preview&#62;/);
  assert.doesNotMatch(edited.html, /Hey all|Fresh pairs/);
  assert.match(edited.text, /^New opening words\.\n\nJUST DROPPED/);
  assert.deepEqual(withIntro({ ...edited, preheader: "Fresh pairs" }, "Hey all.\n\nHere's what landed."), item.content);
  assert.match(requests[0].messages[0].content, /Just dropped:\n- Jordan 4 bred: Size 10 · new · \$180/);
});

test("nothing listed this week: no newsletter, and no Claude call to pay for", async () => {
  const { client, requests } = fakeClaude();
  const store = new MemoryQueueStore();
  const result = await draftNewsletter(store, client, "2026-11-29", hexxo, {
    justDropped: [], belowRetail: [listing("old-deal", { price: 50, originalPrice: 100 })],
  }, ADDRESS);
  assert.equal(result, null);
  assert.equal(requests.length, 0);
  assert.deepEqual(await store.list(), []);
});

test("one newsletter a week: a second draft is refused until the first is rejected", async () => {
  const store = new MemoryQueueStore();
  const week = { justDropped: [listing("bred")], belowRetail: [] };
  const first = await draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week, ADDRESS);
  await assert.rejects(draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week, ADDRESS), /already has a newsletter/);

  await store.transition(first!.item.id, "rejected", "owner", { note: "not this one" });
  assert.ok(await draftNewsletter(store, fakeClaude().client, "2026-11-29", hexxo, week, ADDRESS));
});

test("a seller-typed name can't add HTML to the email, and only https photos are shown", async () => {
  const sneaky = listing("x", { name: `<a href="https://evil.test">Free</a>`, image: "javascript:alert(1)" });
  const result = await draftNewsletter(new MemoryQueueStore(), fakeClaude().client, "2026-11-29", hexxo, {
    justDropped: [sneaky], belowRetail: [],
  }, ADDRESS);
  const { html } = result!.item.content as { html: string };
  assert.doesNotMatch(html, /evil\.test">|javascript:/);
  assert.match(html, /&#60;a href=&#34;https:\/\/evil\.test&#34;&#62;Free/);
});

test("each https photo is swapped for its small copy, and only after Claude has written", async () => {
  const asked: string[] = [];
  const smallPhoto = async (src: string) => (asked.push(src), src.replace("https://img/", "https://small/"));
  const highlights = {
    justDropped: [listing("bred"), listing("odd", { image: "http://img/odd.jpg" })],
    belowRetail: [listing("lou", { price: 100, originalPrice: 200 })],
  };
  const refusing = { beta: { messages: { parse: async () => ({ stop_reason: "refusal", parsed_output: null }) } } } as unknown as Anthropic;
  await assert.rejects(draftNewsletter(new MemoryQueueStore(), refusing, "2026-11-29", hexxo, highlights, ADDRESS, smallPhoto));
  assert.deepEqual(asked, []); // a failed draft uploads nothing

  const result = await draftNewsletter(new MemoryQueueStore(), fakeClaude().client, "2026-11-29", hexxo, highlights, ADDRESS, smallPhoto);
  assert.deepEqual(asked, ["https://img/bred.jpg", "https://img/lou.jpg"]);
  const { html } = result!.item.content as { html: string };
  assert.match(html, /<img src="https:\/\/small\/bred\.jpg"[\s\S]*<img src="https:\/\/small\/lou\.jpg"/);
  assert.doesNotMatch(html, /https:\/\/img\//);
});

test("no mailing address: no newsletter, and no Claude call to pay for", async () => {
  const { client, requests } = fakeClaude();
  await assert.rejects(draftNewsletter(new MemoryQueueStore(), client, "2026-11-29", hexxo, { justDropped: [listing("bred")], belowRetail: [] }, " "),
    /Add EMAIL_POSTAL_ADDRESS/);
  assert.equal(requests.length, 0);
});

test("every product shows once, and the grid has no empty places on a computer or a phone", async () => {
  for (let count = 1; count <= 9; count++) {
    const ids = [..."abcdefghi"].slice(0, count);
    const result = await draftNewsletter(new MemoryQueueStore(), fakeClaude().client, "2026-11-29", hexxo, {
      justDropped: ids.map((id) => listing(id)), belowRetail: [],
    }, ADDRESS);
    const { html } = result!.item.content as { html: string };
    assert.deepEqual([...html.matchAll(/<img src="https:\/\/img\/(\w)\.jpg"/g)].map((m) => m[1]), ids);
    const boxes = [...html.matchAll(/<div class="(half|none)" style="display:[\w-]+;width:([\d.]+)%/g)];
    assert.equal(boxes.reduce((places, b) => places + Math.round(Number(b[2]) / 33.33), 0) % 3, 0, `${count} products on a computer`);
    assert.equal(boxes.filter((b) => b[1] === "half").length % 2, 0, `${count} products on a phone`);
  }
});
