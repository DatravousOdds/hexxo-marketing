import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DraftInputSchema, canTransition, isTerminal, fingerprint, canonicalJson,
  STATUSES, BusinessSchema, BUSINESS, deliveryOf, type FingerprintInput,
} from "../src/index.js";

const base: FingerprintInput = {
  kind: "post",
  channel: "instagram",
  scheduledFor: "2026-12-01T15:00:00Z",
  content: { kind: "post", caption: "Sell fee-free in 2027", hashtags: ["#sneakers"] },
  mediaSha256: ["a".repeat(64)],
};

test("fingerprint ignores key order", async () => {
  const reordered = { mediaSha256: base.mediaSha256, content: base.content, scheduledFor: base.scheduledFor, channel: base.channel, kind: base.kind };
  assert.equal(await fingerprint(base), await fingerprint(reordered));
});

test("fingerprint treats the same moment in two time zones as equal", async () => {
  assert.equal(
    await fingerprint(base),
    await fingerprint({ ...base, scheduledFor: "2026-12-01T09:00:00-06:00" }),
  );
});

test("fingerprint changes when caption, slot or media change", async () => {
  const fp = await fingerprint(base);
  assert.notEqual(fp, await fingerprint({ ...base, content: { ...base.content, caption: "Changed" } as typeof base.content }));
  assert.notEqual(fp, await fingerprint({ ...base, scheduledFor: "2026-12-01T16:00:00Z" }));
  assert.notEqual(fp, await fingerprint({ ...base, mediaSha256: ["b".repeat(64)] }));
});

test("canonicalJson drops undefined keys like JSON.stringify", () => {
  assert.equal(canonicalJson({ b: 1, a: undefined }), '{"b":1}');
});

test("only the owner can approve, and nobody can jump pending -> posted", () => {
  assert.ok(canTransition("pending", "approved", "owner"));
  assert.ok(!canTransition("pending", "approved", "agent"));
  assert.ok(!canTransition("pending", "approved", "system"));
  assert.ok(!canTransition("pending", "posted", "system"));
});

test("terminal statuses have no way out", () => {
  const terminal = STATUSES.filter(isTerminal);
  assert.deepEqual(terminal, ["posted", "rejected", "expired"]);
});

const draft = {
  weekOf: "2026-11-29",
  agent: "social",
  channel: "x",
  scheduledFor: "2026-12-01T15:00:00Z",
  content: { kind: "post", caption: "List by Dec 31, sell fee-free in 2027" },
};

test("a valid draft parses and gets defaults", () => {
  const parsed = DraftInputSchema.parse(draft);
  assert.deepEqual(parsed.media, []);
});

test("drafts are rejected for wrong channel, long caption, or a clip posted for you without its video", () => {
  assert.equal(DraftInputSchema.safeParse({ ...draft, channel: "email" }).success, false);
  assert.equal(DraftInputSchema.safeParse({ ...draft, content: { kind: "post", caption: "x".repeat(281) } }).success, false);
  assert.equal(
    DraftInputSchema.safeParse({ ...draft, channel: "instagram", content: { kind: "clip", caption: "c", hook: "h" } }).success,
    false,
  );
});

test("an Instagram post needs a picture, and the picture's words must fit it", () => {
  const instagram = (content: object) => DraftInputSchema.safeParse({ ...draft, channel: "instagram", content: { kind: "post", caption: "c", ...content } });
  assert.equal(instagram({}).success, false);
  assert.equal(instagram({ picture: { layout: "tip", theme: "red", headline: "Photos that sell" } }).success, false); // a tip with no points
  assert.equal(instagram({ picture: { layout: "statement", theme: "red", headline: "New drops 🔥" } }).success, false);
  assert.equal(instagram({ picture: { layout: "statement", theme: "red", headline: "New drops every week" } }).success, true);
});

test("a TikTok clip can be just the script, since you film and post it yourself", () => {
  const script = DraftInputSchema.parse({
    ...draft, channel: "tiktok", content: { kind: "clip", caption: "c", hook: "h", shots: ["Close-up of the tag"] },
  });
  assert.deepEqual(script.content.kind === "clip" && script.content.shots, ["Close-up of the tag"]);
});

test("an agent can't hand in an approved item", () => {
  const parsed = DraftInputSchema.parse({ ...draft, status: "approved" });
  assert.ok(!("status" in parsed));
});

test("business.json is checked: typos and bad values are refused with a reason", () => {
  const typo = BusinessSchema.safeParse({ ...BUSINESS, timeZone: "America/Chicago" });
  assert.equal(typo.success, false);
  assert.match(String(typo.error), /timeZone/);

  for (const bad of [{ timezone: "Fort Worth" }, { postTime: "noon" }, { website: "hexxo.store" }, { weeklyPosts: [] }]) {
    assert.equal(BusinessSchema.safeParse({ ...BUSINESS, ...bad }).success, false, JSON.stringify(bad));
  }
});

// Nothing sends email yet. As "auto", an approved newsletter would be pretend-sent and marked posted.
test("you send emails yourself: an approved email is handed to you, never sent automatically", () => {
  assert.equal(deliveryOf("email", "email"), "handoff");
});

test("Threads posts go out by themselves; X posts are yours to post, because X charges for each one", () => {
  assert.equal(deliveryOf("post", "threads"), "auto");
  assert.equal(deliveryOf("post", "x"), "handoff");
});

test("approved guides go on the site by themselves", () => {
  assert.equal(deliveryOf("page", "site"), "auto");
});
