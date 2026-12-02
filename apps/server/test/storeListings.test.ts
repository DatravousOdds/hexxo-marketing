import { test } from "node:test";
import assert from "node:assert/strict";
import { activeListings, weeklyHighlights, type Listing } from "../src/agents/storeListings.js";

const source = { projectId: "shop-123", apiKey: "public-web-key", website: "https://hexxo.store" };
const now = new Date("2026-12-02T15:00:00Z"); // Wednesday morning in Fort Worth

// A listing as Firestore's REST API returns it: every value wrapped in its type.
const doc = (id: string, fields: Record<string, unknown>) => ({
  document: { name: `projects/shop-123/databases/(default)/documents/listings/${id}`, fields },
});
const jordan = doc("abc123", {
  productName: { stringValue: "Jordan 4 Bred" }, brand: { stringValue: "Jordan" }, size: { stringValue: "10" },
  condition: { stringValue: "new" }, listingPrice: { integerValue: "180" }, originalPrice: { integerValue: "215" },
  createdAt: { timestampValue: "2026-11-30T10:00:00Z" }, listingType: { stringValue: "standard" },
  userId: { stringValue: "seller-1" },
  images: { arrayValue: { values: [
    { mapValue: { fields: { url: { stringValue: "https://img/side.jpg" }, isPrimary: { booleanValue: false } } } },
    { mapValue: { fields: { url: { stringValue: "https://img/main.jpg" }, isPrimary: { booleanValue: true } } } },
  ] } },
});

/** A stand-in for Firestore that returns `rows` and records the request. */
function firestore(rows: unknown[], status = 200) {
  const calls: Array<{ url: string; body: any }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    const res = new Response(JSON.stringify(rows), { status });
    return Object.defineProperty(res, "url", { value: url }); // a real reply knows its address, key included
  }) as typeof fetch;
  return { fetchFn, calls };
}

test("reads active listings, newest first, with the store's public web key", async () => {
  const { fetchFn, calls } = firestore([]);
  await activeListings(source, now, fetchFn);
  assert.match(calls[0]!.url, /projects\/shop-123\/databases\/\(default\)\/documents:runQuery\?key=public-web-key$/);
  const q = calls[0]!.body.structuredQuery;
  assert.deepEqual(q.where.fieldFilter.value, { stringValue: "active" });
  assert.equal(q.orderBy[0].direction, "DESCENDING");
});

test("a listing comes back as a shopper sees it: main photo, product link, no seller", async () => {
  const { fetchFn } = firestore([jordan]);
  const [listing] = await activeListings(source, now, fetchFn);
  assert.deepEqual(listing, {
    id: "abc123", name: "Jordan 4 Bred", brand: "Jordan", size: "10", condition: "new",
    price: 180, originalPrice: 215, image: "https://img/main.jpg",
    url: "https://hexxo.store/shop/product.html?id=abc123", addedAt: "2026-11-30T10:00:00Z",
  });
});

test("skips releases that aren't out yet, and listings missing a name or price", async () => {
  const release = (id: string, date?: string) => doc(id, {
    ...jordan.document.fields, listingType: { stringValue: "release" },
    ...(date ? { releaseDate: { timestampValue: date } } : {}),
  });
  const { listingPrice: _, ...noPrice } = jordan.document.fields as Record<string, unknown>;
  const { fetchFn } = firestore([
    release("out", "2026-12-01T00:00:00Z"), release("soon", "2026-12-25T00:00:00Z"), release("no-date"),
    doc("no-price", noPrice), {}, // runQuery can also return a row with no document
  ]);
  assert.deepEqual((await activeListings(source, now, fetchFn)).map((l) => l.id), ["out"]);
});

test("a failed read is an error that doesn't show the key", async () => {
  const { fetchFn } = firestore([], 403);
  await assert.rejects(activeListings(source, now, fetchFn), (e: Error) => {
    assert.match(e.message, /HTTP 403/);
    assert.doesNotMatch(e.message, /public-web-key/);
    return true;
  });
});

const listing = (id: string, addedAt: string, price: number, originalPrice: number | null = null): Listing => ({
  id, name: id, brand: "", size: "", condition: "", price, originalPrice, image: null, url: `https://hexxo.store/shop/product.html?id=${id}`, addedAt,
});

test("just dropped is this past week, newest first", () => {
  const { justDropped } = weeklyHighlights([
    listing("tue", "2026-12-01T10:00:00Z", 50), listing("thu", "2026-11-26T16:00:00Z", 50), listing("old", "2026-11-20T10:00:00Z", 50),
  ], now);
  assert.deepEqual(justDropped.map((l) => l.id), ["tue", "thu"]);
});

test("below retail is the biggest markdowns first, without repeating what just dropped", () => {
  const { belowRetail } = weeklyHighlights([
    listing("new-deal", "2026-12-01T10:00:00Z", 50, 100), // already in just dropped
    listing("tenth-off", "2026-11-01T10:00:00Z", 900, 1000), // listed first, but a smaller markdown
    listing("half-off", "2026-11-01T10:00:00Z", 100, 200),
    listing("full-price", "2026-11-01T10:00:00Z", 100, 100),
    listing("no-retail", "2026-11-01T10:00:00Z", 100),
  ], now);
  assert.deepEqual(belowRetail.map((l) => l.id), ["half-off", "tenth-off"]);
});
