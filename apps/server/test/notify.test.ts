import { test } from "node:test";
import assert from "node:assert/strict";
import { resendNotifier } from "../src/notify.js";

/** A stand-in for Resend that answers with `status` and `body`, and records the request. */
function resend(status = 200, body: unknown = { id: "49a3999c" }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { fetchFn, calls };
}

test("emails the owner through Resend, with a link to the dashboard", async () => {
  const { fetchFn, calls } = resend();
  const failure = await resendNotifier("re_test", "owner@example.com", "https://hexxo-marketing.onrender.com", "Hexxo Marketing", fetchFn)(
    "Thursday's newsletter is ready for you to review");

  assert.equal(failure, null);

  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  assert.equal(new Headers(calls[0]!.init.headers).get("Authorization"), "Bearer re_test");
  const email = JSON.parse(String(calls[0]!.init.body));
  assert.deepEqual([email.from, email.to, email.subject], [
    "Hexxo Marketing <onboarding@resend.dev>", "owner@example.com", "Thursday's newsletter is ready for you to review",
  ]);
  assert.match(email.text, /dashboard: https:\/\/hexxo-marketing\.onrender\.com$/);
});

test("a refused email is logged with Resend's reason, never thrown, and the key isn't shown", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const { fetchFn } = resend(403, { statusCode: 403, message: "You can only send testing emails to your own email address" });

  const failure = await resendNotifier("re_test", "someone@example.com", "http://localhost:5173", "Hexxo Marketing", fetchFn)("Hi");
  assert.equal(failure, "Resend: HTTP 403: You can only send testing emails to your own email address");

  const logged = String(errors.mock.calls[0]!.arguments[0]);
  assert.match(logged, /HTTP 403: You can only send testing emails/);
  assert.doesNotMatch(logged, /re_test/);
});

test("a network failure is logged, never thrown", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const down = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
  assert.equal(await resendNotifier("re_test", "owner@example.com", "http://localhost:5173", "Hexxo Marketing", down)("Hi"), "Resend: fetch failed");
  assert.match(String(errors.mock.calls[0]!.arguments[0]), /couldn't email "Hi" \(Resend: fetch failed\)/);
});
