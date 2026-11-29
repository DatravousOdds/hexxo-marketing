import { test, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express, { type ErrorRequestHandler } from "express";
import { requireOwner, supabaseEmailForToken, type EmailForToken } from "../src/auth.js";

// A stand-in for Supabase: each token maps to an email, a missing one is a bad sign-in.
const accounts: Record<string, string> = { "owner-token": "Owner@Example.com", "other-token": "someone@example.com" };
const emailForToken: EmailForToken = async (token) => {
  if (token === "outage-token") throw new Error("Supabase unreachable");
  return accounts[token] ?? null;
};

const app = express();
app.use("/queue", requireOwner("owner@example.com", emailForToken), (_req, res) => { res.json({ ok: true }); });
const onError: ErrorRequestHandler = (_err, _req, res, _next) => { res.status(500).json({ error: "Something went wrong" }); };
app.use(onError);
const server = app.listen(0);
after(() => server.close());

const call = (token?: string) =>
  fetch(`http://localhost:${(server.address() as AddressInfo).port}/queue`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }).then((r) => r.status);

test("no sign-in gets 401", async () => assert.equal(await call(), 401));
test("a sign-in Supabase rejects gets 401, so the dashboard asks you to sign in again", async () => assert.equal(await call("expired-token"), 401));
test("someone else's sign-in gets 403", async () => assert.equal(await call("other-token"), 403));
test("the owner gets through, whatever the email's capitalisation", async () => assert.equal(await call("owner-token"), 200));
test("if Supabase can't be reached it's a 500, not a sign-out", async () => assert.equal(await call("outage-token"), 500));

// supabaseEmailForToken itself, with Supabase's replies faked at the fetch level.
// This branch decides "signed out" (sign in again) vs "error" (stay signed in).
const supabaseReply = (t: TestContext, reply: () => Promise<Response>) =>
  t.mock.method(globalThis, "fetch", reply);
const json = (status: number, body: object) => async () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const check = () => supabaseEmailForToken("https://example.supabase.co", "sb_secret_test");

test("Supabase accepting the sign-in gives that account's email", async (t) => {
  supabaseReply(t, json(200, { id: "u1", aud: "authenticated", email: "owner@example.com" }));
  assert.equal(await check()("token"), "owner@example.com");
});

test("Supabase rejecting the sign-in (403 bad_jwt) means signed out", async (t) => {
  supabaseReply(t, json(403, { code: "bad_jwt", msg: "invalid JWT" }));
  assert.equal(await check()("token"), null);
});

test("Supabase rate-limiting (429) is an error, not a sign-out", async (t) => {
  supabaseReply(t, json(429, { code: "over_request_rate_limit", msg: "too many requests" }));
  await assert.rejects(check()("token"));
});

test("Supabase failing (500) is an error, not a sign-out", async (t) => {
  supabaseReply(t, json(500, { msg: "internal error" }));
  await assert.rejects(check()("token"));
});

test("Supabase unreachable is an error, not a sign-out", async (t) => {
  supabaseReply(t, async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(check()("token"));
});
