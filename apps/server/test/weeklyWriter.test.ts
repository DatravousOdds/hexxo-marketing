import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import Anthropic from "@anthropic-ai/sdk";
import { newsletterToDraft, problemText, remember, weekToDraft, writeDueDrafts, writerStatus } from "../src/agents/weeklyWriter.js";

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

test("the video scripts are checked on their own: a week with posts still gets its videos", async () => {
  const store = new MemoryQueueStore();
  await addPost(store);
  assert.equal(await weekToDraft(store, sundayNoon, FORT_WORTH), null);
  assert.equal(await weekToDraft(store, sundayNoon, FORT_WORTH, "video"), "2026-11-29");
});

test("another agent's post that week doesn't stop the social posts", async () => {
  const store = new MemoryQueueStore();
  await addPost(store, "email");
  assert.equal(await weekToDraft(store, sundayNoon, FORT_WORTH), "2026-11-29");
});

const wednesdayMorning = new Date("2026-12-02T15:00:00Z"); // 9am Wednesday in Fort Worth
const addEmail = (store: MemoryQueueStore, segment = "newsletter") =>
  store.addDraft({
    weekOf: "2026-11-29", agent: "email", channel: "email", scheduledFor: "2026-12-03T10:00:00-06:00",
    content: { kind: "email", subject: "Hi", html: "<p>Hi</p>", text: "Hi", segment },
  });

test("on Wednesday in Fort Worth, with no newsletter yet, it writes that week's", async () => {
  assert.equal(await newsletterToDraft(new MemoryQueueStore(), wednesdayMorning, FORT_WORTH), "2026-11-29");
});

test("the newsletter waits any other day, even when UTC already says Wednesday", async () => {
  const store = new MemoryQueueStore();
  assert.equal(await newsletterToDraft(store, new Date("2026-12-02T05:00:00Z"), FORT_WORTH), null); // 11pm Tuesday in Fort Worth
  assert.equal(await newsletterToDraft(store, new Date("2026-12-03T15:00:00Z"), FORT_WORTH), null); // Thursday
});

test("a week with a newsletter isn't written again, even if you rejected it", async () => {
  const store = new MemoryQueueStore();
  const email = await addEmail(store);
  await store.transition(email.id, "rejected", "owner", { note: "Not this week" });
  assert.equal(await newsletterToDraft(store, wednesdayMorning, FORT_WORTH), null);
});

test("posts or another email that week don't stop the newsletter", async () => {
  const store = new MemoryQueueStore();
  await addPost(store);
  await addEmail(store, "signups-no-listing");
  assert.equal(await newsletterToDraft(store, wednesdayMorning, FORT_WORTH), "2026-11-29");
});

const setUp = { supabase: true, claudeKey: true, storeSettings: true, postalAddress: true, resendKey: true, storeKey: true, online: true };
const shown = (setup: typeof setUp) => writerStatus(setup).map((w) => `${w.name}: ${w.on ? "on" : "off"}. ${w.detail}`);
const newsletterLine = (setup: typeof setUp) => shown(setup).find((line) => line.startsWith("Newsletter:"));

test("with everything set, everything is on and says what it does", () => {
  assert.deepEqual(shown(setUp), [
    "Posts: on. Writes next week's posts every Sunday.",
    "Videos: on. Writes next week's 2 video scripts every Sunday.",
    "Guides: on. Writes one guide for your site every Sunday.",
    "Newsletter: on. Writes Thursday's newsletter every Wednesday.",
    "Newsletter list: on. Copies customers who opted in to emails into your Resend list every hour.",
    "Email pings: on. Emails you when drafts are ready, when a post needs you, and if one goes wrong.",
  ]);
});

test("online without the store settings, the newsletter is off and says what to add in Render", () => {
  assert.deepEqual(newsletterLine({ ...setUp, storeSettings: false }),
    "Newsletter: off. Add STORE_FIREBASE_PROJECT_ID and STORE_FIREBASE_API_KEY in Render > Environment to turn it on.");
  assert.equal(newsletterLine({ ...setUp, postalAddress: false }), "Newsletter: off. Add EMAIL_POSTAL_ADDRESS in Render > Environment to turn it on.");
});

test("on your machine without any keys, everything is off and names every missing setting", () => {
  assert.deepEqual(shown({ ...setUp, claudeKey: false, storeSettings: false, resendKey: false, storeKey: false, online: false }), [
    "Posts: off. Add ANTHROPIC_API_KEY to apps/server/.env to turn it on.",
    "Videos: off. Add ANTHROPIC_API_KEY to apps/server/.env to turn it on.",
    "Guides: off. Add ANTHROPIC_API_KEY to apps/server/.env to turn it on.",
    "Newsletter: off. Add ANTHROPIC_API_KEY, STORE_FIREBASE_PROJECT_ID, and STORE_FIREBASE_API_KEY to apps/server/.env to turn it on.",
    "Newsletter list: off. Add STORE_FIREBASE_SERVICE_ACCOUNT and RESEND_API_KEY to apps/server/.env to turn it on.",
    "Email pings: off. Add RESEND_API_KEY to apps/server/.env to turn it on.",
  ]);
  // The store settings alone aren't enough: Claude writes the words.
  assert.equal(newsletterLine({ ...setUp, claudeKey: false }), "Newsletter: off. Add ANTHROPIC_API_KEY in Render > Environment to turn it on.");
});

test("with the queue in memory, everything is off, even with every key", () => {
  assert.ok(writerStatus({ ...setUp, supabase: false }).every((w) => !w.on));
});

// A stand-in for Claude that writes posts for every slot, or the newsletter's words.
const claude = {
  beta: { messages: { parse: async () => ({
    stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
    parsed_output: {
      posts: Array.from({ length: 10 }, (_, i) => ({ slot: i + 1, caption: `Post ${i + 1}`, hashtags: [] })),
      slug: "sell-sneakers", title: "Sell sneakers", metaDescription: "How to sell.", sections: [],
      subject: "New this week", preheader: "Fresh pairs", intro: "Here's what landed.",
      scripts: [1, 2].map((slot) => ({ slot, hook: "Hook", shots: ["Tag"], onScreenText: [], caption: "Video", hashtags: [] })),
    },
  }) } },
} as unknown as Anthropic;

test("on Sunday it writes the posts, the video scripts and a guide, emails you once about all of them, and not again next hour", async (t) => {
  t.mock.method(console, "log", () => {});
  const store = new MemoryQueueStore();
  const pings: string[] = [];
  const notify = async (subject: string) => { pings.push(subject); };

  await writeDueDrafts(store, claude, null, notify, sundayNoon);
  await writeDueDrafts(store, claude, null, notify, new Date(sundayNoon.getTime() + 60 * 60_000));

  assert.deepEqual(pings, ["Ready to review: next week's posts, next week's video scripts, and a guide for your site"]);
});

test("on Wednesday it writes the newsletter from the store and emails you once", async (t) => {
  t.mock.method(console, "log", () => {});
  process.env.EMAIL_POSTAL_ADDRESS = "1 Main St";
  t.after(() => { delete process.env.EMAIL_POSTAL_ADDRESS; });
  // The store's one new listing, as Firestore returns it.
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify([{ document: {
    name: "projects/p/databases/(default)/documents/listings/abc",
    fields: { productName: { stringValue: "Jordan 4 Bred" }, listingPrice: { integerValue: "180" }, createdAt: { timestampValue: "2026-12-01T10:00:00Z" } },
  } }])));
  const store = new MemoryQueueStore();
  const pings: string[] = [];
  const notify = async (subject: string) => { pings.push(subject); };
  const source = { projectId: "p", apiKey: "k", website: "https://hexxo.store" };

  await writeDueDrafts(store, claude, source, notify, wednesdayMorning);
  await writeDueDrafts(store, claude, source, notify, new Date(wednesdayMorning.getTime() + 60 * 60_000));

  assert.deepEqual(pings, ["Ready to review: Thursday's newsletter"]);
  assert.equal((await store.list()).length, 1);
});

test("a failure reads as words: Claude's own reason, and a plain hint for a wrong key", () => {
  const body = (message: string) => ({ type: "error", error: { type: "x", message } });
  assert.equal(problemText(new Anthropic.AuthenticationError(401, body("invalid x-api-key"), undefined, new Headers())),
    "Claude rejected the API key. Check ANTHROPIC_API_KEY.");
  assert.equal(problemText(new Anthropic.BadRequestError(400, body("Your credit balance is too low"), undefined, new Headers())),
    "Claude: Your credit balance is too low");
  assert.equal(problemText(new Error("Store: couldn't read listings (HTTP 403)")), "Store: couldn't read listings (HTTP 403)");
});

test("a check reports each job it ran: why it failed, or null when it went fine", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const down = { beta: { messages: { parse: async () => { throw new Error("Claude timed out"); } } } } as unknown as Anthropic;
  const pings: string[] = [];
  const notify = async (subject: string) => { pings.push(subject); };

  // Sunday: posts, videos and the guide all fail, the newsletter isn't due, and there's nothing to email about.
  assert.deepEqual(await writeDueDrafts(new MemoryQueueStore(), down, null, notify, sundayNoon),
    { Posts: "Claude timed out", Videos: "Claude timed out", Guides: "Claude timed out" });
  assert.deepEqual(pings, []);

  assert.deepEqual(await writeDueDrafts(new MemoryQueueStore(), claude, null, notify, sundayNoon), { Posts: null, Videos: null, Guides: null });
});

test("a job's failure is kept until that job works again; jobs that didn't run are left alone", () => {
  const problems = new Map<string, { at: string; message: string }>();
  remember(problems, { Posts: "Claude timed out", Newsletter: "Store: HTTP 403" }, sundayNoon);
  remember(problems, { Posts: null }, wednesdayMorning);
  assert.deepEqual([...problems], [["Newsletter", { at: sundayNoon.toISOString(), message: "Store: HTTP 403" }]]);
});
