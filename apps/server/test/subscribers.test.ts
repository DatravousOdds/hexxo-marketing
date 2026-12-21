import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { newsletterEmails, serviceAccountFromEnv, syncList, type ServiceAccount } from "../src/subscribers.js";

const NOW = Date.parse("2026-12-11T15:00:00Z");
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account: ServiceAccount = {
  project_id: "hexxo-store",
  client_email: "hexxo-marketing-reader@hexxo-store.iam.gserviceaccount.com",
  private_key: keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

test("a missing key is off; a broken one stops the server without showing the key", () => {
  assert.equal(serviceAccountFromEnv(""), null);
  assert.deepEqual(serviceAccountFromEnv(JSON.stringify({ ...account, type: "service_account" })), account);
  assert.throws(() => serviceAccountFromEnv("{not json, secret-value"), (e: Error) => !e.message.includes("secret-value"));
  assert.throws(() => serviceAccountFromEnv(JSON.stringify({ project_id: "hexxo-store" })), /isn't a Google service account key/);
});

test("reads only the emails of customers who opted in, signed in with the read-only key", async () => {
  let query: unknown;
  const newsletter = (booleanValue: boolean) => ({ mapValue: { fields: { newsletter: { booleanValue } } } });
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const jwt = new URLSearchParams(String(init?.body)).get("assertion")!;
      const [header, claims, signature] = jwt.split(".");
      // Signed with the key, so Google can check it came from this account.
      assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${claims}`), keys.publicKey, Buffer.from(signature!, "base64url")));
      assert.deepEqual(JSON.parse(Buffer.from(claims!, "base64url").toString()), {
        iss: account.client_email, scope: "https://www.googleapis.com/auth/datastore",
        aud: "https://oauth2.googleapis.com/token", iat: NOW / 1000, exp: NOW / 1000 + 3600,
      });
      return Response.json({ access_token: "google-token" });
    }
    assert.equal(url, "https://firestore.googleapis.com/v1/projects/hexxo-store/databases/(default)/documents:runQuery");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer google-token");
    query = JSON.parse(String(init?.body));
    return Response.json([
      { document: { fields: { email: { stringValue: " Ana@Example.org " }, appSettings: newsletter(true) } } },
      { document: { fields: { email: { stringValue: "ben@example.org" } } } },               // ticked the box at signup, never touched the switch
      { document: { fields: { email: { stringValue: "cy@example.org" }, appSettings: newsletter(false) } } }, // ticked it, then switched it off
      { document: { fields: { email: { stringValue: "test@example.com" }, appSettings: newsletter(true) } } }, // a store test account
      { document: { fields: {} } },                                      // no email saved
      { document: { fields: { email: { stringValue: "not-an-email" } } } },
      { readTime: "2026-12-11T15:00:00Z" },                              // Firestore's closing row
    ]);
  }) as typeof fetch;

  assert.deepEqual(await newsletterEmails(account, fetchFn, NOW), new Set(["ana@example.org", "ben@example.org"]));
  assert.deepEqual(query, {
    structuredQuery: {
      from: [{ collectionId: "userProfiles" }],
      where: { compositeFilter: { op: "OR", filters: [
        { fieldFilter: { field: { fieldPath: "appSettings.newsletter" }, op: "EQUAL", value: { booleanValue: true } } },
        { fieldFilter: { field: { fieldPath: "notification" }, op: "EQUAL", value: { booleanValue: true } } },
      ] } },
      select: { fields: [{ fieldPath: "email" }, { fieldPath: "appSettings.newsletter" }] },
    },
  });
});

test("an answer that stops partway is an error, never a shorter list", async () => {
  const fetchFn = (async (input: string | URL) => String(input).includes("oauth2")
    ? Response.json({ access_token: "google-token" })
    : Response.json([
      { document: { fields: { email: { stringValue: "ana@example.com" } } } },
      { error: { code: 503, message: "The service is currently unavailable." } },
    ])) as typeof fetch;
  await assert.rejects(newsletterEmails(account, fetchFn, NOW), /stopped partway: The service is currently unavailable/);
});

/** A stand-in for Resend with a "newsletter" list. `known` are people Resend has but not on the list. */
function resend(onList: Array<{ id: string; email: string }>, known: string[] = [], refuse: string[] = []) {
  const calls: string[] = [];
  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const call = `${init?.method ?? "GET"} ${url.pathname}${url.search}`;
    calls.push(init?.body ? `${call} ${String(init.body)}` : call);
    if (url.pathname === "/segments") return Response.json({ data: [{ id: "seg-1", name: "newsletter" }] });
    if (url.pathname === "/segments/seg-1/contacts") {
      // Two pages, to check it reads past the first 100.
      const first = !url.searchParams.has("after");
      return Response.json({ has_more: first, data: first ? onList.slice(0, 1) : onList.slice(1) });
    }
    const email = decodeURIComponent(url.pathname.split("/")[2] ?? "");
    if (refuse.includes(email) || refuse.some((r) => String(init?.body).includes(r))) {
      return Response.json({ message: "Invalid email" }, { status: 422 });
    }
    if (init?.method === "POST" && url.pathname.endsWith("/segments/seg-1") && !known.includes(email)) {
      return Response.json({ message: "Contact not found" }, { status: 404 });
    }
    return Response.json({ ok: true });
  }) as typeof fetch;
  return { fetchFn, calls };
}

const noPause = async () => {};

test("adds who switched it on, takes off who switched it off, and leaves everyone else alone", async () => {
  const r = resend(
    [{ id: "c-ana", email: "Ana@example.com" }, { id: "c-old", email: "old@example.com" }],
    ["ben@example.com"],
  );
  const result = await syncList("re_key", "newsletter", new Set(["ana@example.com", "ben@example.com", "cy@example.com"]), r.fetchFn, noPause);

  assert.deepEqual(result, { added: 2, removed: 1, failed: 0, reason: null });
  assert.deepEqual(r.calls.filter((c) => !c.startsWith("GET")), [
    "POST /contacts/ben%40example.com/segments/seg-1",                    // Resend knows Ben: added as he is
    "POST /contacts/cy%40example.com/segments/seg-1",                     // Resend doesn't know Cy...
    `POST /contacts ${JSON.stringify({ email: "cy@example.com", segments: [{ id: "seg-1" }] })}`, // ...so Cy is made new
    "DELETE /contacts/c-old/segments/seg-1",
  ]);
  assert.ok(r.calls.includes("GET /segments/seg-1/contacts?limit=100&after=c-ana"));
});

test("an empty answer from the store never empties the list", async () => {
  const r = resend([{ id: "c-ana", email: "ana@example.com" }]);
  await assert.rejects(syncList("re_key", "newsletter", new Set(), r.fetchFn, noPause), /left as it was/);
  assert.ok(r.calls.every((c) => !c.startsWith("DELETE")));
});

test("one person Resend won't take is skipped and reported, and the rest still go on", async () => {
  const r = resend([], [], ["bad@example.com"]);
  const result = await syncList("re_key", "newsletter", new Set(["bad@example.com", "ok@example.com"]), r.fetchFn, noPause);
  assert.deepEqual(result, { added: 1, removed: 0, failed: 1, reason: "Invalid email" });
});

test("no list with that name: it stops and says so", async () => {
  const fetchFn = (async () => Response.json({ data: [] })) as unknown as typeof fetch;
  await assert.rejects(syncList("re_key", "newsletter", new Set(["a@example.com"]), fetchFn, noPause), /no segment named "newsletter"/);
});
