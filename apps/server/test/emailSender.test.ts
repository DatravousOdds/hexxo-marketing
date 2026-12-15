import { test } from "node:test";
import assert from "node:assert/strict";
import { resendSender, UNSUBSCRIBE_LINK } from "../src/publish/email.js";
import { PostByHand, SendRefused } from "../src/publish/senders.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";

const signal = new AbortController().signal;
const FROM = "Hexxo <news@hexxo.store>";

async function newsletter(html = `<p>New drops</p>\n<p><a href="${UNSUBSCRIBE_LINK}">Unsubscribe</a></p>`) {
  return new MemoryQueueStore().addDraft({
    weekOf: "2026-11-29", agent: "email", channel: "email", scheduledFor: "2026-12-03T10:00:00-06:00",
    content: { kind: "email", subject: "New this week", preheader: "", html, text: `New drops\n\nUnsubscribe: ${UNSUBSCRIBE_LINK}`, segment: "newsletter" },
  });
}

/** A stand-in for Resend: answers each step, and records what was sent. */
function resend(
  send: { status?: number; body?: unknown; fail?: boolean } = {},
  segments = [{ id: "seg-1", name: "newsletter" }],
  members = [{ id: "c-1", email: "ana@example.com" }],
) {
  const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.includes("/contacts")) return Response.json({ object: "list", has_more: false, data: members });
    if (url.includes("/segments")) return Response.json({ object: "list", has_more: false, data: segments });
    if (send.fail) throw new TypeError("fetch failed");
    return Response.json(send.body ?? { object: "broadcast", id: "b-1" }, { status: send.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

test("an approved newsletter goes to the whole Resend list in one call", async () => {
  const r = resend();
  const sent = await resendSender("re_key", FROM, r.fetchFn)(await newsletter(), signal);

  assert.deepEqual(sent, { externalUrl: "https://resend.com/broadcasts" });
  assert.equal(r.calls.length, 3);
  assert.match(r.calls[0]!.url, /\/segments\?limit=100$/);
  assert.equal(r.calls[1]!.url, "https://api.resend.com/segments/seg-1/contacts?limit=1");
  assert.equal(r.calls[2]!.url, "https://api.resend.com/broadcasts");
  assert.equal(r.calls[2]!.method, "POST");
  assert.equal(r.calls[2]!.auth, "Bearer re_key");
  assert.deepEqual(r.calls[2]!.body, {
    segment_id: "seg-1", from: FROM, subject: "New this week", name: "New this week", send: true,
    html: `<p>New drops</p>\n<p><a href="${UNSUBSCRIBE_LINK}">Unsubscribe</a></p>`,
    text: `New drops\n\nUnsubscribe: ${UNSUBSCRIBE_LINK}`,
  });
});

test("no unsubscribe link, or no list with that name: it comes to you, and nothing is sent", async () => {
  const noLink = resend();
  await assert.rejects(resendSender("re_key", FROM, noLink.fetchFn)(await newsletter("<p>New drops</p>"), signal),
    (e) => e instanceof PostByHand && /no unsubscribe link/.test(e.message));
  assert.equal(noLink.calls.length, 0);

  const noList = resend({}, [{ id: "seg-2", name: "customers" }]);
  await assert.rejects(resendSender("re_key", FROM, noList.fetchFn)(await newsletter(), signal),
    (e) => e instanceof PostByHand && /no list named "newsletter"/.test(e.message));
  assert.ok(noList.calls.every((c) => !c.url.endsWith("/broadcasts"))); // never reached the send call
});

test("an empty list comes to you instead of showing posted with nobody emailed", async () => {
  const empty = resend({}, undefined, []);
  await assert.rejects(resendSender("re_key", FROM, empty.fetchFn)(await newsletter(), signal),
    (e) => e instanceof PostByHand && /has nobody on it/.test(e.message));
  assert.ok(empty.calls.every((c) => !c.url.endsWith("/broadcasts")));
});

test("Resend clearly says no: it fails with Retry. No clear answer: not sure, so it comes to you to check", async () => {
  const refused = resend({ status: 403, body: { name: "validation_error", message: "The hexxo.store domain is not verified." } });
  await assert.rejects(resendSender("re_key", FROM, refused.fetchFn)(await newsletter(), signal),
    (e) => e instanceof SendRefused && /domain is not verified/.test(e.message));

  // A plain Error (not SendRefused or PostByHand) is what publishItem treats as "not sure".
  for (const answer of [{ status: 500 }, { fail: true }]) {
    await assert.rejects(resendSender("re_key", FROM, resend(answer).fetchFn)(await newsletter(), signal),
      (e) => e instanceof Error && !(e instanceof SendRefused) && !(e instanceof PostByHand));
  }
});
