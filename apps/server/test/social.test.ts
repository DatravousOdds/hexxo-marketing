import { test } from "node:test";
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import type { Business } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { draftSocialWeek, localTime, nextSunday, pickPictured } from "../src/agents/social.js";

// Fixed here, not read from business.json, so changing the real settings can't break these tests.
const hexxo: Business = {
  name: "Hexxo", website: "https://hexxo.store", timezone: "America/Chicago", postTime: "12:00",
  weeklyPosts: [
    { day: "Monday", channel: "x" }, { day: "Tuesday", channel: "threads" }, { day: "Wednesday", channel: "x" },
    { day: "Thursday", channel: "threads" }, { day: "Friday", channel: "x" },
  ],
};

// A stand-in for Claude: returns the posts we give it and records the request.
function fakeClaude(posts: Array<{ slot: number; caption: string; hashtags: string[]; picture?: object | null }>) {
  const requests: any[] = [];
  const client = {
    beta: { messages: { parse: async (req: any) => {
      requests.push(req);
      return { stop_reason: "end_turn", parsed_output: { posts }, usage: { input_tokens: 1, output_tokens: 1 } };
    } } },
  } as unknown as Anthropic;
  return { client, requests };
}
const statement = { layout: "statement", theme: "red", label: "", headline: "0% fees in 2027", subline: "", points: ["stray"] };
// Each comes with a picture, because any X post may be picked to have one. It's dropped from the text-only ones.
const fivePosts = [1, 2, 3, 4, 5].map((slot) => ({ slot, caption: `Post ${slot}`, hashtags: ["#sneakers"], picture: statement }));
// With one X or LinkedIn post in the week, a low roll makes it text-only and a high one gives it a picture.
const low = () => 0;
const high = () => 0.9;

test("a posting time gets the right offset in winter and summer", () => {
  assert.equal(localTime("2026-12-01", "12:00", "America/Chicago"), "2026-12-01T12:00:00-06:00");
  assert.equal(localTime("2027-07-01", "12:00", "America/Chicago"), "2027-07-01T12:00:00-05:00");
});

test("a posting time is right on the day the clocks change, and where the offset is zero", () => {
  // Clocks jump 2am to 3am that morning. A single lookup would say -06:00 here.
  assert.equal(localTime("2027-03-14", "03:00", "America/Chicago"), "2027-03-14T03:00:00-05:00");
  assert.equal(localTime("2026-12-01", "09:30", "Europe/London"), "2026-12-01T09:30:00+00:00");
});

test("the batch's Sunday is counted in the business's timezone", () => {
  assert.equal(nextSunday(new Date("2026-11-28T18:00:00Z"), "America/Chicago"), "2026-11-29"); // Saturday
  assert.equal(nextSunday(new Date("2026-11-29T18:00:00Z"), "America/Chicago"), "2026-11-29"); // Sunday itself
  assert.equal(nextSunday(new Date("2026-11-30T03:00:00Z"), "America/Chicago"), "2026-11-29"); // still Sunday night in Fort Worth
});

test("another business's settings reach the posts and the prompt", async () => {
  const acme: Business = {
    name: "Acme", website: "https://acme.test/shop/", timezone: "Europe/London", postTime: "09:30",
    weeklyPosts: [{ day: "Saturday", channel: "threads" }],
  };
  const { client, requests } = fakeClaude([{ slot: 1, caption: "Hi", hashtags: [] }]);

  const { saved } = await draftSocialWeek(new MemoryQueueStore(), client, "2026-11-29", acme);

  assert.equal(saved[0]!.scheduledFor, "2026-12-05T09:30:00+00:00");
  assert.match(String((saved[0]!.content as { link?: string }).link), /^https:\/\/acme\.test\/shop\/\?utm_source=threads&/);
  assert.match(requests[0].messages[0].content, /posts for Acme/);
});

test("saves five pending drafts, Monday to Friday at noon, alternating X and Threads", async () => {
  const store = new MemoryQueueStore();
  const { client, requests } = fakeClaude(fivePosts);

  const { saved, skipped } = await draftSocialWeek(store, client, "2026-11-29", hexxo);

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
  const tooLong = { slot: 1, caption: "x".repeat(281), hashtags: [], picture: statement }; // over X's 280
  const { client } = fakeClaude([tooLong, ...fivePosts.slice(1)]);

  const { saved, skipped } = await draftSocialWeek(store, client, "2026-11-29", hexxo);

  assert.equal(saved.length, 4);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0]!, /Slot 1:.*280/);
});

test("won't draft the same week twice, until the first batch is rejected", async () => {
  const store = new MemoryQueueStore();
  const { saved } = await draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29", hexxo);

  await assert.rejects(draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29", hexxo), /already has 5 social drafts/);

  for (const item of saved) await store.transition(item.id, "rejected", "owner");
  assert.equal((await draftSocialWeek(store, fakeClaude(fivePosts).client, "2026-11-29", hexxo)).saved.length, 5);
});

test("hashtags Claude writes without a # are saved with one", async () => {
  const store = new MemoryQueueStore();
  const bare = fivePosts.map((p) => ({ ...p, hashtags: ["sneakers", "#resell"] }));

  const { saved } = await draftSocialWeek(store, fakeClaude(bare).client, "2026-11-29", hexxo);

  assert.deepEqual((saved[0]!.content as { hashtags: string[] }).hashtags, ["#sneakers", "#resell"]);
});

test("each post's length budget leaves room for its real link: 23 characters on X, the whole link on Threads", async () => {
  const { client, requests } = fakeClaude(fivePosts);
  await draftSocialWeek(new MemoryQueueStore(), client, "2026-11-29", hexxo);
  const prompt: string = requests[0].messages[0].content;
  const threadsLink = "https://hexxo.store/?utm_source=threads&utm_medium=social&utm_campaign=week-2026-11-29";
  assert.match(prompt, /Slot 1: X, .*at most 253 characters/); // 280 - 23 - 4
  assert.match(prompt, new RegExp(`Slot 2: Threads, .*at most ${500 - threadsLink.length - 4} characters`));
});

const withInstagram: Business = { ...hexxo, weeklyPosts: [{ day: "Monday", channel: "instagram" }, { day: "Tuesday", channel: "instagram" }, { day: "Wednesday", channel: "x" }] };

test("an Instagram day gets a post with its picture; empty fields are left out, points stay only on a tip, a text-only X post gets none", async () => {
  const tip = { layout: "tip", theme: "white", label: "Seller tip", headline: "Photos that sell", subline: "", points: ["Daylight", "Plain background"] };
  const { client, requests } = fakeClaude([
    { slot: 1, caption: "Fees", hashtags: [], picture: statement },
    { slot: 2, caption: "Tips", hashtags: [], picture: tip },
    { slot: 3, caption: "X post", hashtags: [], picture: statement }, // whatever Claude says, a text-only post has no picture
  ]);

  const { saved, skipped } = await draftSocialWeek(new MemoryQueueStore(), client, "2026-11-29", withInstagram, low);

  assert.deepEqual(skipped, []);
  assert.deepEqual(saved.map((i) => i.content.kind === "post" && i.content.picture), [
    { layout: "statement", theme: "red", headline: "0% fees in 2027", points: [] },
    { layout: "tip", theme: "white", label: "Seller tip", headline: "Photos that sell", points: ["Daylight", "Plain background"] },
    undefined,
  ]);
  const prompt: string = requests[0].messages[0].content;
  assert.match(prompt, /Slot 1: Instagram, Monday/);
  assert.match(prompt, /Slot 1: .*With a picture\./);
  assert.match(prompt, /Slot 3: .*Text only\./);
  assert.match(prompt, /No emoji/);
});

test("an Instagram post whose picture breaks the rules, or that has none, is skipped; the rest are saved", async () => {
  const { saved, skipped } = await draftSocialWeek(new MemoryQueueStore(), fakeClaude([
    { slot: 1, caption: "a", hashtags: [], picture: { ...statement, headline: "New drops 🔥" } },
    { slot: 2, caption: "b", hashtags: [], picture: null },
    { slot: 3, caption: "c", hashtags: [], picture: null },
  ]).client, "2026-11-29", withInstagram, low);

  assert.deepEqual(saved.map((i) => i.channel), ["x"]);
  assert.match(skipped[0]!, /Slot 1:[\s\S]*No emoji/);
  assert.match(skipped[1]!, /Slot 2:[\s\S]*needs a picture/);
});

test("a week where no post was picked tells Claude every picture is null", async () => {
  const { client, requests } = fakeClaude(fivePosts);
  await draftSocialWeek(new MemoryQueueStore(), client, "2026-11-29", { ...hexxo, weeklyPosts: [{ day: "Monday", channel: "x" }, { day: "Tuesday", channel: "threads" }] }, low);
  assert.match(requests[0].messages[0].content, /Every post's picture is null/);
});

test("a LinkedIn day becomes a LinkedIn draft, named LinkedIn to Claude, with room left for its whole link", async () => {
  const withLinkedIn: Business = { ...hexxo, weeklyPosts: [{ day: "Tuesday", channel: "linkedin" }] };
  const { client, requests } = fakeClaude([{ slot: 1, caption: "Building Hexxo in DFW", hashtags: [], picture: statement }]);

  const { saved } = await draftSocialWeek(new MemoryQueueStore(), client, "2026-11-29", withLinkedIn, high);

  assert.deepEqual(saved.map((i) => [i.channel, i.scheduledFor]), [["linkedin", "2026-12-01T12:00:00-06:00"]]);
  assert.deepEqual(saved[0]!.content.kind === "post" && saved[0]!.content.picture, { layout: "statement", theme: "red", headline: "0% fees in 2027", points: [] });
  const link = "https://hexxo.store/?utm_source=linkedin&utm_medium=social&utm_campaign=week-2026-11-29";
  assert.match(requests[0].messages[0].content, new RegExp(`Slot 1: LinkedIn, .*at most ${3000 - link.length - 4} characters`));
});

test("a LinkedIn post picked for a picture is skipped if Claude gives none", async () => {
  const withLinkedIn: Business = { ...hexxo, weeklyPosts: [{ day: "Tuesday", channel: "linkedin" }, { day: "Wednesday", channel: "threads" }] };
  const { saved, skipped } = await draftSocialWeek(new MemoryQueueStore(), fakeClaude([
    { slot: 1, caption: "a", hashtags: [], picture: null },
    { slot: 2, caption: "b", hashtags: [], picture: null },
  ]).client, "2026-11-29", withLinkedIn, high);

  assert.deepEqual(saved.map((i) => i.channel), ["threads"]);
  assert.match(skipped[0]!, /Slot 1: this LinkedIn post needs a picture/);
});

test("half the X and LinkedIn posts get a picture, not always the same ones; Instagram always does, Threads never", () => {
  const slots = ["x", "instagram", "threads", "linkedin", "x", "x"].map((channel, i) => ({ slot: i + 1, channel }));
  const picks = new Set<string>();
  for (let week = 0; week < 200; week++) {
    const pictured = pickPictured(slots);
    assert.ok(pictured.has(2) && !pictured.has(3));
    assert.equal(pictured.size, 3); // Instagram, plus 2 of the 4 mixed ones
    picks.add([...pictured].sort().join());
  }
  assert.ok(picks.size > 1);
});

test("a lone X or LinkedIn post has a picture some weeks and not others", () => {
  assert.equal(pickPictured([{ slot: 1, channel: "linkedin" }], low).size, 0);
  assert.equal(pickPictured([{ slot: 1, channel: "linkedin" }], high).size, 1);
});

test("an X post that was picked is saved with its picture", async () => {
  const oneX: Business = { ...hexxo, weeklyPosts: [{ day: "Monday", channel: "x" }] };
  const { saved } = await draftSocialWeek(new MemoryQueueStore(), fakeClaude(fivePosts).client, "2026-11-29", oneX, high);
  assert.equal(saved[0]!.content.kind === "post" && saved[0]!.content.picture?.headline, "0% fees in 2027");
});
