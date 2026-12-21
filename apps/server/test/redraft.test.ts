import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { fingerprintOf } from "@hexxo/shared";
import { redraftWaiting } from "../src/agents/redraft.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { SupabaseQueueStore, toRow } from "../src/store/supabaseStore.js";

const LINK = "https://hexxo.store/?utm_source=threads";

// A stand-in for Claude: answers with `words` (or throws it), and records what it was asked.
function fakeClaude(words: object | Error) {
  const asked: string[] = [];
  const client = { beta: { messages: { parse: async (req: any) => {
    asked.push(req.messages[0].content);
    if (words instanceof Error) throw words;
    return { stop_reason: "end_turn", parsed_output: { cantDo: "", ...words } };
  } } } } as unknown as Anthropic;
  return { client, asked };
}

async function edited(store: MemoryQueueStore, content: object, note = "Make it shorter", channel = "threads", agent = "social") {
  const item = await store.addDraft({ weekOf: "2026-12-06", agent, channel, scheduledFor: "2026-12-08T12:00:00-06:00", content });
  return store.transition(item.id, "revising", "owner", { note });
}
const post = { kind: "post", caption: "A long caption about new drops", hashtags: ["#sneakers"], link: LINK };

test("Edit on a post: it's redone from your note and comes back to approve, with its link kept", async () => {
  const store = new MemoryQueueStore();
  const { id, fingerprint } = await edited(store, post);
  const { client, asked } = fakeClaude({ caption: "New drops", hashtags: ["DFW"] });

  await redraftWaiting(store, client, new Map());

  const back = (await store.get(id))!;
  assert.deepEqual([back.status, back.revision, back.lastError], ["pending", 2, null]);
  assert.deepEqual(back.content, { kind: "post", caption: "New drops", hashtags: ["#DFW"], link: LINK });
  assert.notEqual(back.fingerprint, fingerprint);
  assert.equal(back.fingerprint, await fingerprintOf(back)); // or approving it would approve the old version
  assert.match(asked[0]!, /The owner's note: Make it shorter/);
  assert.match(asked[0]!, /A long caption about new drops/);
  assert.match(asked[0]!, new RegExp(`at most ${500 - LINK.length - 4} characters`));
});

test("Edit on an Instagram post can change its picture too, and the picture's words still have to fit", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = new MemoryQueueStore();
  const picture = { layout: "statement", theme: "red", headline: "0% fees in 2027", points: [] };
  const { id, fingerprint } = await edited(store, { ...post, picture }, "Make the picture black", "instagram");
  const newPicture = { layout: "statement", theme: "black", label: "", headline: "0% fees in 2027", subline: "List by Dec 31", points: [] };
  const { client, asked } = fakeClaude({ caption: "New drops", hashtags: [], picture: newPicture });

  await redraftWaiting(store, client, new Map());

  const back = (await store.get(id))!;
  assert.deepEqual([back.status, back.revision], ["pending", 2]);
  assert.deepEqual(back.content.kind === "post" && back.content.picture,
    { layout: "statement", theme: "black", headline: "0% fees in 2027", subline: "List by Dec 31", points: [] });
  assert.notEqual(back.fingerprint, fingerprint); // approving covers the new picture
  assert.match(asked[0]!, /"theme": "red"/);
  assert.match(asked[0]!, /No emoji/);

  // A rewrite whose picture breaks the rules comes back unchanged, with the reason.
  await store.transition(id, "revising", "owner", { note: "Add some fire" });
  await redraftWaiting(store, fakeClaude({ caption: "New drops", hashtags: [], picture: { ...newPicture, headline: "New drops 🔥" } }).client, new Map());
  const after = (await store.get(id))!;
  assert.deepEqual([after.status, after.revision, after.content], ["pending", 2, back.content]);
  assert.match(after.lastError!, /No emoji/);
});

test("Edit on a video script redoes the script", async () => {
  const store = new MemoryQueueStore();
  const { id } = await edited(store, { kind: "clip", hook: "Old hook", caption: "Old", shots: ["Tag"] }, "New hook", "tiktok", "video");
  const words = { hook: "Is your pair real?", caption: "New", shots: ["Tag", "Box"], onScreenText: [], hashtags: [] };
  await redraftWaiting(store, fakeClaude(words).client, new Map());
  assert.deepEqual((await store.get(id))!.content, { kind: "clip", ...words, aiGenerated: false });
});

test("Edit on the newsletter redoes the words and leaves the store's products alone", async () => {
  const store = new MemoryQueueStore();
  const products = "\n\nJUST DROPPED\n\nJordan 4\n$180\nhttps://hexxo.store/abc";
  const { id } = await edited(store, {
    kind: "email", segment: "newsletter", subject: "Old", preheader: "", text: `Old intro.${products}`, html: "<!--preheader--><!--/preheader--><!--intro-->Old intro.<!--/intro--><h2>Just dropped</h2><p>Jordan 4</p>",
  }, "Friendlier", "email", "email");
  await redraftWaiting(store, fakeClaude({ subject: "Hey", preheader: "New pairs", intro: "Hi <you>.\n\nLook." }).client, new Map());
  const { html, ...rest } = (await store.get(id))!.content as { html: string };
  assert.deepEqual(rest, { kind: "email", segment: "newsletter", subject: "Hey", preheader: "New pairs", text: `Hi <you>.\n\nLook.${products}` });
  assert.match(html, /^<!--preheader-->New pairs<!--\/preheader--><!--intro--><p[^>]*>Hi &#60;you&#62;\.<\/p>\n<p[^>]*>Look\.<\/p><!--\/intro--><h2>Just dropped<\/h2><p>Jordan 4<\/p>$/);
});

test("Edit on a guide redoes the page and keeps its address", async () => {
  const store = new MemoryQueueStore();
  const { id } = await edited(store, { kind: "page", path: "/guides/sell", title: "Old", metaDescription: "Old", html: "<p>Old words</p>" }, "Simpler", "site", "seo_geo");
  const { client, asked } = fakeClaude({ title: "New", metaDescription: "New", intro: "Simple.", sections: [] });
  await redraftWaiting(store, client, new Map());
  assert.deepEqual((await store.get(id))!.content, { kind: "page", path: "/guides/sell", title: "New", metaDescription: "New", html: "<p>Simple.</p>" });
  assert.match(asked[0]!, /Old words/);
});

test("a note the writer can't follow comes back saying so", async () => {
  const store = new MemoryQueueStore();
  const { id } = await edited(store, post, "Move it to Friday");
  await redraftWaiting(store, fakeClaude({ caption: "Same", hashtags: [], cantDo: "I can't change the day." }).client, new Map());
  assert.equal((await store.get(id))!.lastError, "From the writer: I can't change the day.");
});

test("a failed try comes back unchanged with the reason, and isn't paid for again until you press Edit again", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = new MemoryQueueStore();
  const before = await edited(store, post);
  const { client, asked } = fakeClaude(new Error("Claude timed out"));
  const finished = new Map();

  await redraftWaiting(store, client, finished);
  await redraftWaiting(store, client, finished);

  const back = (await store.get(before.id))!;
  assert.deepEqual([back.status, back.revision, back.content, back.fingerprint], ["pending", 1, before.content, before.fingerprint]);
  assert.match(back.lastError!, /same version \(Claude timed out\)\. Press Edit to try again/);
  assert.equal(asked.length, 1);

  await store.transition(before.id, "revising", "owner", { note: "Try again" });
  await redraftWaiting(store, client, finished);
  assert.equal(asked.length, 2);
});

test("if saving fails, only the saving is repeated, not the paid call", async (t) => {
  t.mock.method(console, "error", () => {});
  class SaveFails extends MemoryQueueStore {
    down = true;
    override async transition(...args: Parameters<MemoryQueueStore["transition"]>) {
      if (args[2] === "agent" && this.down) throw new Error("database down");
      return super.transition(...args);
    }
  }
  const store = new SaveFails();
  const { id } = await edited(store, post);
  const { client, asked } = fakeClaude({ caption: "New drops", hashtags: [] });
  const finished = new Map();

  await redraftWaiting(store, client, finished);
  assert.equal((await store.get(id))!.status, "revising");
  store.down = false;
  await redraftWaiting(store, client, finished);

  assert.equal((await store.get(id))!.revision, 2);
  assert.equal(asked.length, 1);
  assert.equal(finished.size, 0);
});

test("if a save worked but its answer got lost, your next Edit still gets a fresh rewrite", async (t) => {
  t.mock.method(console, "error", () => {});
  class AnswerLost extends MemoryQueueStore {
    lost = false;
    override async transition(...args: Parameters<MemoryQueueStore["transition"]>) {
      const item = await super.transition(...args);
      if (args[2] === "agent" && !this.lost) { this.lost = true; throw new Error("connection reset"); }
      return item;
    }
  }
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-07T15:00:00Z") });
  const store = new AnswerLost();
  const { id } = await edited(store, post);
  const finished = new Map();
  await redraftWaiting(store, fakeClaude({ caption: "First rewrite", hashtags: [] }).client, finished);

  t.mock.timers.tick(60_000);
  await store.transition(id, "revising", "owner", { note: "Once more" });
  await redraftWaiting(store, fakeClaude({ caption: "Second rewrite", hashtags: [] }).client, finished);
  assert.equal(((await store.get(id))!.content as { caption: string }).caption, "Second rewrite");
});

test("a post whose time passed while it was being redone stays expired", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = new MemoryQueueStore();
  const { id } = await edited(store, post);
  const { client } = fakeClaude({ caption: "Too late", hashtags: [] });
  const slow = { beta: { messages: { parse: async (req: never) => {
    await store.transition(id, "expired", "system");
    return client.beta.messages.parse(req);
  } } } } as unknown as Anthropic;
  const finished = new Map();

  await redraftWaiting(store, slow, finished);
  assert.deepEqual([(await store.get(id))!.status, finished.size], ["expired", 0]);
});

test("without the writer's keys, or for a kind nothing writes yet, it comes back saying so", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = new MemoryQueueStore();
  const a = await edited(store, post);
  await redraftWaiting(store, null, new Map());
  assert.match((await store.get(a.id))!.lastError!, /needs Supabase and ANTHROPIC_API_KEY/);

  const b = await edited(store, { kind: "reddit_reply", subreddit: "r/Sneakers", title: "Hi", body: "Hello" }, "Shorter", "reddit", "community");
  const { client, asked } = fakeClaude({});
  await redraftWaiting(store, client, new Map());
  assert.match((await store.get(b.id))!.lastError!, /no writer for this kind/);
  assert.equal(asked.length, 0);
});

test("in Supabase, a rewrite saves the new words, and no other move touches them", async (t) => {
  const row = toRow(await edited(new MemoryQueueStore(), post));
  const saved: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    if (init.method === "PATCH") saved.push(JSON.parse(String(init.body)));
    return Response.json([row]);
  });
  const store = new SupabaseQueueStore("http://supabase.test", "key");
  const content = { kind: "post" as const, caption: "New", hashtags: [] };

  await store.transition(row.id, "pending", "agent", { redraft: { content, fingerprint: "new" } });
  await store.transition(row.id, "expired", "system");

  assert.deepEqual([saved[0].content, saved[0].fingerprint, saved[0].revision, saved[0].status_by], [content, "new", 2, "agent"]);
  assert.equal("content" in saved[1] || "fingerprint" in saved[1], false);
});
