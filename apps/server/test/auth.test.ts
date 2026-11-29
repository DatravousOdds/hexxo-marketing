import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express, { type ErrorRequestHandler } from "express";
import { requireOwner, type EmailForToken } from "../src/auth.js";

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
