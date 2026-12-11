import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { remindToApprove, REMIND_MS } from "../src/publish/reminders.js";
import { startScheduler, tick, TICK_MS } from "../src/publish/scheduler.js";
import { SendRefused, realSender, type Sender } from "../src/publish/senders.js";

const NOON = "2026-12-08T12:00:00-06:00"; // Fort Worth
const noon = new Date(NOON);
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-06T12:00:00Z") }); // you approve on Sunday

const ok: Sender = async () => ({ externalUrl: "https://www.threads.com/@hexxo/post/abc" });
const inbox = () => {
  const emails: Array<{ subject: string; details?: string }> = [];
  return { emails, notify: async (subject: string, details?: string) => { emails.push({ subject, details }); } };
};

async function draft(store: MemoryQueueStore, channel: string, caption = "New drops this week", scheduledFor = NOON) {
  return store.addDraft({ weekOf: "2026-12-06", agent: "social", channel, scheduledFor, content: { kind: "post", caption } });
}
async function approved(...args: Parameters<typeof draft>) {
  return args[0].transition((await draft(...args)).id, "approved", "owner");
}

test("a post you haven't approved emails you once, 3 hours before its time", async () => {
  const store = new MemoryQueueStore();
  await draft(store, "threads");
  await approved(store, "x"); // already answered
  const { emails, notify } = inbox();
  const nineAm = noon.getTime() - REMIND_MS;
  const minute = (n: number) => new Date(nineAm + n * TICK_MS);

  await remindToApprove(store, notify, minute(-2), minute(-1));
  assert.equal(emails.length, 0); // too soon
  await remindToApprove(store, notify, minute(-1), minute(0));
  await remindToApprove(store, notify, minute(0), minute(1));

  assert.equal(emails.length, 1);
  assert.match(emails[0]!.subject, /^Approve by 12:00\sPM: Threads post “New drops this week”$/);
  assert.match(emails[0]!.details!, /it won't go out/);
});

test("at its time, a post you make yourself emails you; one that goes out by itself doesn't", async () => {
  const store = new MemoryQueueStore();
  await approved(store, "x");
  await approved(store, "threads");
  const { emails, notify } = inbox();

  await tick(store, () => noon, ok, notify);
  await tick(store, () => new Date(noon.getTime() + TICK_MS), ok, notify);

  assert.deepEqual(emails.map((e) => e.subject), ["Your turn: X post “New drops this week”"]);
  assert.match(emails[0]!.details!, /press Mark posted/);
});

test("a guide is named by its title (here real posting is off, so it comes to you)", async () => {
  const store = new MemoryQueueStore();
  const { id } = await store.addDraft({ weekOf: "2026-12-06", agent: "seo_geo", channel: "site", scheduledFor: NOON,
    content: { kind: "page", path: "/guides/sell", title: "Where to sell sneakers", metaDescription: "x", html: "<p>x</p>" } });
  await store.transition(id, "approved", "owner");
  const { emails, notify } = inbox();
  await tick(store, () => noon, realSender({}), notify);
  assert.equal(emails[0]!.subject, "Needs a look: Guide “Where to sell sneakers”");
});

test("a post that goes wrong emails you the reason", async () => {
  const store = new MemoryQueueStore();
  await approved(store, "threads");
  const { emails, notify } = inbox();

  await tick(store, () => noon, async () => { throw new SendRefused("Threads is down"); }, notify);

  assert.deepEqual(emails, [{
    subject: "Needs a look: Threads post “New drops this week”", details: "Needs a look: Threads post “New drops this week”\nThreads is down",
  }]);
});

test("several at once are one email, and a long or multi-line post is cut to one short line", async () => {
  const store = new MemoryQueueStore();
  await approved(store, "x", `Line one\nline two ${"👟".repeat(60)}`);
  await approved(store, "x", "Second");
  const { emails, notify } = inbox();

  await tick(store, () => noon, ok, notify);

  assert.equal(emails.length, 1);
  assert.equal(emails[0]!.subject, `Your turn: X post “Line one line two ${"👟".repeat(32)}…” (and 1 more)`);
  assert.match(emails[0]!.details!, /“Second”/);
});

test("the running timer sends the reminder, and one held up by a Supabase outage still goes out", async (t) => {
  class Flaky extends MemoryQueueStore {
    down = false;
    override async list(...args: Parameters<MemoryQueueStore["list"]>) {
      if (this.down) throw new Error("database down");
      return super.list(...args);
    }
  }
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "error", () => {});
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const store = new Flaky();
  await draft(store, "threads");
  const { emails, notify } = inbox();
  const runAt = async (ms: number) => { mock.timers.setTime(ms); t.mock.timers.tick(TICK_MS); await settle(); };
  const nineAm = noon.getTime() - REMIND_MS;

  mock.timers.setTime(nineAm - TICK_MS);
  startScheduler(store, ok, notify);
  await settle();
  store.down = true;
  await runAt(nineAm);
  assert.equal(emails.length, 0);
  store.down = false;
  await runAt(nineAm + TICK_MS);
  await runAt(nineAm + 2 * TICK_MS);
  assert.equal(emails.length, 1);
});
