import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryConnectionStore } from "../src/connections.js";
import { linkedinLine, linkedinLogin } from "../src/linkedinLogin.js";

const app = { clientId: "client-1", clientSecret: "client-secret", redirectUri: "https://hexxo-marketing.onrender.com/api/linkedin/callback" };
const NOW = Date.parse("2026-12-14T15:00:00Z");
const PAGE = "urn:li:organization:2414183";

/** A stand-in for LinkedIn: answers each address with `replies`, and records what was asked. */
function linkedinApi(replies: Record<string, { status?: number; body: unknown }> = {}) {
  const all: Record<string, { status?: number; body: unknown }> = {
    "/oauth/v2/accessToken": { body: { access_token: "60-day-token", expires_in: 5_184_000, scope: "w_organization_social,rw_organization_admin" } },
    "/rest/organizationAcls": { body: { elements: [{ organization: PAGE, role: "ADMINISTRATOR", state: "APPROVED" }] } },
    ...replies,
  };
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const reply = all[url.pathname] ?? { status: 404, body: {} };
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const stateOf = (allowPage: string) => new URL(allowPage).searchParams.get("state")!;

test("Connect sends you to LinkedIn's Allow page, asking only to post as your page and find it", () => {
  const page = linkedinLogin(app, new MemoryConnectionStore(), linkedinApi().fetchFn, () => NOW).start();
  const url = new URL(page);
  assert.equal(url.origin + url.pathname, "https://www.linkedin.com/oauth/v2/authorization");
  assert.deepEqual(Object.fromEntries([...url.searchParams].filter(([k]) => k !== "state")), {
    response_type: "code", client_id: "client-1", redirect_uri: app.redirectUri, scope: "w_organization_social rw_organization_admin",
  });
  assert.match(page, /scope=w_organization_social%20rw_organization_admin/);
  assert.match(stateOf(page), /^[0-9a-f-]{36}$/);
});

test("after you allow it, the code becomes 60-day access to post as the page you run", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn, calls } = linkedinApi();
  const login = linkedinLogin(app, connections, fetchFn, () => NOW);

  await login.finish({ code: "code-from-linkedin", state: stateOf(login.start()) });

  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(calls[0]!.init!.body))), {
    grant_type: "authorization_code", code: "code-from-linkedin", client_id: "client-1", client_secret: "client-secret", redirect_uri: app.redirectUri,
  });
  assert.deepEqual(Object.fromEntries(calls[1]!.url.searchParams), { q: "roleAssignee", role: "ADMINISTRATOR", state: "APPROVED" });
  assert.deepEqual(calls[1]!.init!.headers, { Authorization: "Bearer 60-day-token", "LinkedIn-Version": "202611", "X-Restli-Protocol-Version": "2.0.0" });
  assert.deepEqual(await connections.get("linkedin"), {
    channel: "linkedin", accountId: PAGE, accessToken: "60-day-token", expiresAt: "2027-02-12T15:00:00.000Z",
  });
  assert.equal(login.problem(), null);
});

test("the page is found under either name LinkedIn's examples use for it", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn } = linkedinApi({ "/rest/organizationAcls": { body: { elements: [{ organizationTarget: PAGE }] } } });
  const login = linkedinLogin(app, connections, fetchFn, () => NOW);
  await login.finish({ code: "c", state: stateOf(login.start()) });
  assert.equal((await connections.get("linkedin"))?.accountId, PAGE);
});

test("a reply that isn't from a Connect you clicked, or is reused, or says you didn't allow it, saves nothing", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn, calls } = linkedinApi();
  const login = linkedinLogin(app, connections, fetchFn, () => NOW);

  await assert.rejects(login.finish({ code: "c", state: "made-up" }), /old or wasn't started here/);
  const state = stateOf(login.start());
  await assert.rejects(login.finish({ error: "user_cancelled_authorize", state }), /didn't allow access/);
  await assert.rejects(login.finish({ code: "c", state }), /old or wasn't started here/); // each one works once

  assert.equal(calls.length, 0);
  assert.equal(await connections.get("linkedin"), null);
  assert.match(login.problem()!.message, /old or wasn't started here/);
});

test("when LinkedIn itself refuses, the dashboard shows LinkedIn's reason, not that you didn't allow it", async () => {
  const connections = new MemoryConnectionStore();
  const login = linkedinLogin(app, connections, linkedinApi().fetchFn, () => NOW);
  const refusal = { error: "invalid_scope_error", error_description: "The requested permission scope is not valid" };

  await assert.rejects(login.finish({ ...refusal, state: stateOf(login.start()) }));
  assert.equal(login.problem()!.message, "LinkedIn refused to connect: The requested permission scope is not valid");

  await assert.rejects(login.finish({ error: "server_error", state: stateOf(login.start()) })); // no description given
  assert.equal(login.problem()!.message, "LinkedIn refused to connect: server_error");
  assert.equal(await connections.get("linkedin"), null);
});

test("no page, or more than one, saves nothing and says why", async () => {
  for (const [elements, reason] of [[[], /isn't an admin of any page/], [[{ organization: PAGE }, { organization: "urn:li:organization:9" }], /admin of 2 pages/]] as const) {
    const connections = new MemoryConnectionStore();
    const login = linkedinLogin(app, connections, linkedinApi({ "/rest/organizationAcls": { body: { elements } } }).fetchFn, () => NOW);
    await assert.rejects(login.finish({ code: "c", state: stateOf(login.start()) }), reason);
    assert.equal(await connections.get("linkedin"), null);
  }
});

test("a refusal from LinkedIn gives its reason, never the secret or a token", async () => {
  const { fetchFn } = linkedinApi({ "/oauth/v2/accessToken": { status: 400, body: { error: "invalid_request", error_description: "authorization code expired" } } });
  const login = linkedinLogin(app, new MemoryConnectionStore(), fetchFn, () => NOW);
  await assert.rejects(login.finish({ code: "c", state: stateOf(login.start()) }), (e: Error) => {
    assert.equal(e.message, "LinkedIn: couldn't finish connecting (HTTP 400: authorization code expired)");
    return true;
  });
});

test("the LinkedIn line says what to do next, with a Connect button once the app is set up", () => {
  const setup = { live: true, supabase: true, appSettings: true, online: false, redirectUri: app.redirectUri, timeZone: "America/Chicago" };
  const now = new Date(NOW);
  const saved = { channel: "linkedin" as const, accountId: PAGE, accessToken: "t", expiresAt: "2027-02-12T15:00:00.000Z" };

  assert.match(linkedinLine({ ...setup, appSettings: false }, null, null, now).detail, /Add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET to apps\/server\/.env/);
  const notYet = linkedinLine(setup, null, null, now);
  assert.equal(notYet.connectPath, "/linkedin/connect");
  assert.match(notYet.detail, new RegExp(`redirect URL must be ${app.redirectUri}`));
  assert.equal(linkedinLine(setup, saved, null, now).on, true);
  assert.equal(linkedinLine({ ...setup, live: false }, saved, null, now).on, false);
  assert.match(linkedinLine(setup, saved, null, now).detail, /Connected to your page until Feb 12/);
  assert.match(linkedinLine(setup, saved, null, new Date("2027-02-13T00:00:00Z")).detail, /ran out/);
});

test("selects only the configured organization from approved pages", async () => {
  const connections = new MemoryConnectionStore();
  const { fetchFn } = linkedinApi({ "/rest/organizationAcls": { body: { elements: [{ organization: PAGE }, { organization: "urn:li:organization:9" }] } } });
  const login = linkedinLogin({ ...app, organizationId: "9" }, connections, fetchFn, () => NOW);
  await login.finish({ code: "c", state: stateOf(login.start()) });
  assert.equal((await connections.get("linkedin"))?.accountId, "urn:li:organization:9");
});
