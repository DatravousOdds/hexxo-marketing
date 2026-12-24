import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { supabasePhotos } from "../src/agents/newsletterPhotos.js";

const SUPABASE = "https://db.example";
const SRC = "https://firebasestorage.example/o/shoe.png?alt=media&token=abc";

// A stand-in for the store and Supabase: serves the photo at SRC and records what gets saved.
function fakeWeb(photo: () => Response, saveStatus = 200) {
  const saved: Array<{ url: string; headers: Headers; body: Buffer }> = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === SRC) return photo();
    saved.push({ url, headers: new Headers(init?.headers), body: Buffer.from(init!.body as Uint8Array) });
    return Response.json({ Key: "k", Id: "1" }, { status: saveStatus });
  }) as typeof fetch;
  return { fetchFn, saved };
}

test("a full-size store photo is saved as a 400px JPEG in Supabase, and the email links to that copy", async () => {
  // See-through, like a product photo with its background removed.
  const png = await sharp({ create: { width: 1200, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const { fetchFn, saved } = fakeWeb(() => new Response(png));
  const link = await supabasePhotos(SUPABASE, "service-key", fetchFn)(SRC);

  assert.equal(saved.length, 1);
  assert.match(saved[0]!.url, /^https:\/\/db\.example\/storage\/v1\/object\/newsletter-photos\/[0-9a-f]{32}\.jpg$/);
  assert.equal(link, saved[0]!.url.replace("/object/", "/object/public/"));
  assert.equal(saved[0]!.headers.get("x-upsert"), "true"); // drafting again replaces the copy
  const { format, width, height } = await sharp(saved[0]!.body).metadata();
  assert.deepEqual([format, width, height], ["jpeg", 400, 300]);
  const { data } = await sharp(saved[0]!.body).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0]! > 240 && data[1]! > 240 && data[2]! > 240, "see-through parts turn white, not black");
});

test("if the photo can't be fetched, read or saved, the email keeps the original photo", async (t) => {
  t.mock.method(console, "error", () => {});
  const jpeg = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#888888" } }).jpeg().toBuffer();
  const cases = [
    ["the store says 404", fakeWeb(() => new Response("gone", { status: 404 }))],
    ["it isn't a picture", fakeWeb(() => new Response("<html>"))],
    ["Supabase refuses it", fakeWeb(() => new Response(jpeg), 500)],
  ] as const;
  for (const [why, { fetchFn }] of cases) {
    assert.equal(await supabasePhotos(SUPABASE, "service-key", fetchFn)(SRC), SRC, why);
  }
});
