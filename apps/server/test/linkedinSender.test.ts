import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryConnectionStore } from "../src/connections.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { linkedinSender } from "../src/publish/linkedin.js";
import { PostByHand, SendRefused } from "../src/publish/senders.js";

const signal = new AbortController().signal;
const author = "urn:li:organization:42";
async function setup(expiresAt = "2099-01-01T00:00:00Z") {
  const connections = new MemoryConnectionStore();
  await connections.save({ channel: "linkedin", accountId: author, accessToken: "test", expiresAt });
  const item = await new MemoryQueueStore().addDraft({
    weekOf: "2026-11-29", agent: "social", channel: "linkedin", scheduledFor: "2026-12-01T12:00:00-06:00",
    content: { kind: "post", caption: "New (today)", hashtags: ["#DFW"], link: "https://hexxo.store/" },
  });
  return { connections, item };
}

test("uploads the approved JPEG, verifies it and publishes as the page", async () => {
  const { connections, item } = await setup();
  if (item.content.kind !== "post") return assert.fail();
  item.content.picture = { layout: "statement", theme: "red", headline: "New today", points: [] };
  const calls: string[] = [];
  const send = linkedinSender(connections, "42", async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test");
    if (path === "/rest/images") {
      assert.equal(JSON.parse(String(init?.body)).initializeUploadRequest.owner, author);
      return Response.json({ value: { image: "urn:li:image:abc", uploadUrl: "https://www.linkedin.com/upload" } });
    }
    if (path === "/upload") {
      assert.equal(init?.method, "PUT");
      assert.ok(init.body instanceof Uint8Array && init.body[0] === 255 && init.body[1] === 216);
      return new Response();
    }
    if (path.startsWith("/rest/images/")) return Response.json({ status: "AVAILABLE" });
    const body = JSON.parse(String(init?.body));
    assert.equal(body.author, author);
    assert.equal(body.content.media.id, "urn:li:image:abc");
    assert.ok(body.commentary.includes("New \\(today\\)") && body.commentary.includes("DFW") && body.commentary.includes("https://hexxo.store/"));
    return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:123" } });
  });
  assert.equal((await send(item, signal)).externalUrl, "https://www.linkedin.com/feed/update/urn:li:share:123/");
  assert.deepEqual(calls, ["/rest/images", "/upload", "/rest/images/urn%3Ali%3Aimage%3Aabc", "/rest/posts"]);
});

test("wrong page and expired access never reach LinkedIn", async () => {
  for (const [id, expiry] of [["43", undefined], ["42", "2000-01-01"]] as const) {
    const { connections, item } = await setup(expiry);
    await assert.rejects(linkedinSender(connections, id, async () => assert.fail())(item, signal), PostByHand);
  }
});

test("only clear refusals are retryable", async () => {
  const { connections, item } = await setup();
  for (const status of [403, 422, 500]) {
    const send = linkedinSender(connections, undefined, async () => new Response(null, { status }));
    await assert.rejects(send(item, signal), (e) => (e instanceof SendRefused) === (status === 403));
  }
});
