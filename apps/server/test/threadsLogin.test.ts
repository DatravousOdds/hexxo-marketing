import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryConnectionStore } from "../src/connections.js";
import { currentThreadsLine, threadsLine, threadsLogin } from "../src/threadsLogin.js";

const app = { appId: "app-1", appSecret: "app-secret", redirectUri: "https://hexxo-marketing.onrender.com/api/threads/callback" };
const NOW = Date.parse("2026-12-02T15:00:00Z");

/** A stand-in for Threads: answers each address with `replies`, and records what was asked. */
function threadsApi(replies: Record<string, { status?: number; body: unknown }> = {
  "/oauth/access_token": { body: { access_token: "hour-token", user_id: 1789 } },
  "/access_token": { body: { access_token: "60-day-token", token_type: "bearer", expires_in: 5_184_000 } },
  "/v1.0/me": { body: { id: "1789" } },
}) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const reply = replies[url.pathname] ?? { status: 404, body: {} };
    // A string body is sent as-is: raw JSON can hold numbers too long for JavaScript.
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const stateOf = (allowPage: string) => new URL(allowPage).searchParams.get("state")!;

test("Connect sends you to Threads' Allow page, asking only to read your profile and publish", () => {
  const login = threadsLogin(app, new MemoryConnectionStore(), threadsApi().fetchFn, () => NOW);
  const page = new URL(login.start());
  assert.equal(page.origin + page.pathname, "https://threads.com/oauth/authorize");
  assert.deepEqual(Object.fromEntries([...page.searchParams].filter(([k]) => k !== "state")), {
    client_id: "app-1", redirect_uri: app.redirectUri, scope: "threads_basic,threads_content_publish", response_type: "code",
  });
  assert.match(page.searchParams.get("state")!, /^[0-9a-f-]{36}$/);
});

test("after you allow it, the code becomes 60-day access, saved for Threads", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn, calls } = threadsApi();
  const login = threadsLogin(app, connections, fetchFn, () => NOW);

  await login.finish({ code: "code-from-threads", state: stateOf(login.start()) });

  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(calls[0]!.init!.body))), {
    client_id: "app-1", client_secret: "app-secret", grant_type: "authorization_code", redirect_uri: app.redirectUri, code: "code-from-threads",
  });
  assert.deepEqual(Object.fromEntries(calls[1]!.url.searchParams), { grant_type: "th_exchange_token", client_secret: "app-secret", access_token: "hour-token" });
  assert.deepEqual(Object.fromEntries(calls[2]!.url.searchParams), { fields: "id", access_token: "60-day-token" });
  assert.deepEqual(await connections.get("threads"), {
    channel: "threads", accountId: "1789", accessToken: "60-day-token", expiresAt: "2027-01-31T15:00:00.000Z",
  });
  assert.equal(login.problem(), null);
});

test("a 17-digit account ID is saved exactly, not rounded", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn } = threadsApi({
    "/oauth/access_token": { body: '{"access_token":"hour-token","user_id":28884315424598497}' },
    "/access_token": { body: { access_token: "60-day-token", token_type: "bearer", expires_in: 5_184_000 } },
    "/v1.0/me": { body: '{"id":"28884315424598497"}' },
  });
  const login = threadsLogin(app, connections, fetchFn, () => NOW);
  await login.finish({ code: "c", state: stateOf(login.start()) });
  assert.equal((await connections.get("threads"))?.accountId, "28884315424598497");
});

test("a reply that isn't from a Connect you clicked, or is reused or too old, is refused without asking Threads", async () => {
  let now = NOW;
  const { fetchFn, calls } = threadsApi();
  const login = threadsLogin(app, new MemoryConnectionStore(), fetchFn, () => now);

  await assert.rejects(login.finish({ code: "c", state: "made-up" }), /old or wasn't started here/);
  const state = stateOf(login.start());
  await login.finish({ code: "c", state });
  await assert.rejects(login.finish({ code: "c", state }), /old or wasn't started here/); // each one works once

  const late = stateOf(login.start());
  now += 11 * 60_000;
  await assert.rejects(login.finish({ code: "c", state: late }), /old or wasn't started here/);
  assert.equal(calls.length, 3); // only the one good connect reached Threads
});

test("if you don't allow it, nothing is saved and the dashboard can say why; it clears once you connect", async () => {
  const connections = new MemoryConnectionStore();
  const login = threadsLogin(app, connections, threadsApi().fetchFn, () => NOW);

  await assert.rejects(login.finish({ error: "access_denied", state: stateOf(login.start()) }), /didn't allow access/);
  assert.equal(await connections.get("threads"), null);
  assert.deepEqual(login.problem(), { at: "2026-12-02T15:00:00.000Z", message: "Threads: you didn't allow access, so nothing was connected." });

  await login.finish({ code: "c", state: stateOf(login.start()) });
  assert.equal(login.problem(), null);
});

test("a refusal from Threads gives its reason, never the app secret or a token", async () => {
  const { fetchFn } = threadsApi({
    "/oauth/access_token": { body: { access_token: "hour-token", user_id: 1 } },
    "/access_token": { status: 400, body: { error: { message: "Error validating client secret" } } },
  });
  const login = threadsLogin(app, new MemoryConnectionStore(), fetchFn, () => NOW);
  await assert.rejects(login.finish({ code: "c", state: stateOf(login.start()) }), (e: Error) => {
    assert.equal(e.message, "Threads: couldn't get lasting access (HTTP 400: Error validating client secret)");
    assert.doesNotMatch(e.message, /app-secret|hour-token/);
    return true;
  });
});

const DAY = 24 * 60 * 60_000;
const savedWith = async (daysLeft: number) => {
  const connections = new MemoryConnectionStore();
  await connections.save({ channel: "threads", accountId: "1789", accessToken: "old-token", expiresAt: new Date(NOW + daysLeft * DAY).toISOString() });
  return connections;
};
const renewal = { "/refresh_access_token": { body: { access_token: "new-token", token_type: "bearer", expires_in: 5_184_000 } } };

test("access a week old is renewed for another 60 days, on the same account", async () => {
  const connections = await savedWith(53);
  const { fetchFn, calls } = threadsApi(renewal);
  await threadsLogin(app, connections, fetchFn, () => NOW).renew();

  assert.deepEqual(Object.fromEntries(calls[0]!.url.searchParams), { grant_type: "th_refresh_token", access_token: "old-token" });
  assert.deepEqual(await connections.get("threads"), {
    channel: "threads", accountId: "1789", accessToken: "new-token", expiresAt: "2027-01-31T15:00:00.000Z",
  });
});

test("nothing is renewed when it's newer than a week, already ran out, or was never connected", async () => {
  const { fetchFn, calls } = threadsApi(renewal);
  for (const connections of [await savedWith(54), await savedWith(0), new MemoryConnectionStore()]) {
    await threadsLogin(app, connections, fetchFn, () => NOW).renew();
  }
  assert.equal(calls.length, 0);
});

test("a failed renewal keeps the access you have, shows why without the token, and clears once one works", async (t) => {
  t.mock.method(console, "error", () => {});
  const connections = await savedWith(30);
  const replies: Parameters<typeof threadsApi>[0] = { "/refresh_access_token": { status: 400, body: { error: { message: "Try again later" } } } };
  const login = threadsLogin(app, connections, threadsApi(replies).fetchFn, () => NOW);

  await login.renew();
  assert.equal((await connections.get("threads"))?.accessToken, "old-token");
  assert.deepEqual(login.problem(), { at: "2026-12-02T15:00:00.000Z", message: "Threads: couldn't renew the access (HTTP 400: Try again later)" });

  Object.assign(replies, renewal);
  await login.renew();
  assert.equal((await connections.get("threads"))?.accessToken, "new-token");
  assert.equal(login.problem(), null);
});

const setup = { supabase: true, appSettings: true, live: true, online: true, redirectUri: app.redirectUri, timeZone: "America/Chicago" };
const connection = { channel: "threads" as const, accountId: "1", accessToken: "t", expiresAt: "2027-01-31T15:00:00.000Z" };
const at = new Date(NOW);

test("the Threads line says what to do next, with a Connect button once the app is set up", () => {
  assert.deepEqual(threadsLine({ ...setup, appSettings: false }, null, null, at), {
    name: "Threads", on: false, detail: "Add THREADS_APP_ID and THREADS_APP_SECRET in Render > Environment to turn it on.",
  });
  assert.deepEqual(threadsLine(setup, null, null, at), {
    name: "Threads", on: false, connectPath: "/threads/connect", problem: null,
    detail: "Not connected, so approved posts come to you. Your Meta app's redirect address must be https://hexxo-marketing.onrender.com/api/threads/callback",
  });
  assert.equal(threadsLine(setup, connection, null, at).detail, "Posts what you approve by itself. Connected until Jan 31, and renews itself.");
  assert.equal(threadsLine(setup, connection, null, at).on, true);
  const ranOut = threadsLine(setup, connection, null, new Date("2027-02-01T00:00:00Z"));
  assert.deepEqual([ranOut.on, ranOut.detail], [false, "The access ran out, so approved posts come to you. Connect again."]);
  const notLive = threadsLine({ ...setup, live: false }, connection, null, at);
  assert.deepEqual([notLive.on, notLive.detail], [false, "Connected, but real posting is off, so approved posts come to you. Set PUBLISH_LIVE to true in Render > Environment."]);
});

test("if the connection can't be read (setup file not run yet), only the Threads line says so", async () => {
  const missingTable = { get: async () => { throw new Error("Supabase: Could not find the table 'public.queue_connections'"); }, save: async () => {} };
  assert.deepEqual(await currentThreadsLine(setup, missingTable, null, at), {
    name: "Threads", on: false, detail: "Couldn't read the connection. If you haven't yet, run the newest Supabase setup file.",
    problem: { at: "2026-12-02T15:00:00.000Z", message: "Supabase: Could not find the table 'public.queue_connections'" },
  });
});
