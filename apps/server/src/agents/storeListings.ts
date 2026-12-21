import { timeLimitedFetch } from "../timeLimitedFetch.js";

/** One product for sale in the store, with only what a shopper sees: never who is selling it. */
export type Listing = {
  id: string;
  name: string;
  brand: string;
  size: string;
  condition: string;
  price: number; // whole dollars
  originalPrice: number | null; // retail, when the seller gave one
  image: string | null;
  url: string; // the product page
  addedAt: string;
};

/** The store's public Firebase web settings (the same ones its pages use) and its website. */
export type StoreSource = { projectId: string; apiKey: string; website: string };

/** The store settings from apps/server/.env (or Render), or null if either is missing. */
export function storeSourceFromEnv(website: string): StoreSource | null {
  const { STORE_FIREBASE_PROJECT_ID: projectId, STORE_FIREBASE_API_KEY: apiKey } = process.env;
  return projectId && apiKey ? { projectId, apiKey, website } : null;
}

// shortcut: one page of the 500 newest active listings; page through with a cursor if the store ever has more.
// It needs them all, not a sample: Firestore can't compare two fields, so "below retail" is found here.
const MAX_LISTINGS = 500;
const STORE_TIMEOUT_MS = 15_000;
const JUST_DROPPED = 9; // full rows in the newsletter's three-across grid, like the 6 below
const BELOW_RETAIL = 6;

// Firestore's REST API wraps each value in its type, like { stringValue: "Nike" }.
type Value = {
  stringValue?: string; integerValue?: string; doubleValue?: number; booleanValue?: boolean;
  timestampValue?: string; arrayValue?: { values?: Value[] }; mapValue?: { fields?: Record<string, Value> };
};
type Doc = { name: string; fields?: Record<string, Value> };

const text = (v?: Value) => v?.stringValue ?? null;
const dollars = (v?: Value) => {
  const n = Number(v?.integerValue ?? v?.doubleValue);
  return Number.isFinite(n) ? n : null;
};

/** A listing as a shopper sees it, or null if it can't be bought yet or is missing what a newsletter needs. */
function toListing(doc: Doc, website: string, now: Date): Listing | null {
  const f = doc.fields ?? {};
  const releasesAt = f.releaseDate?.timestampValue;
  // Same rule as the store's pages: a release shows only once its date has come.
  if (text(f.listingType) === "release" && !(releasesAt && Date.parse(releasesAt) <= now.getTime())) return null;

  const name = text(f.productName);
  const price = dollars(f.listingPrice);
  const addedAt = f.createdAt?.timestampValue;
  if (!name || price === null || !addedAt) return null;

  const id = doc.name.split("/").pop()!;
  const photos = (f.images?.arrayValue?.values ?? []).map((v) => v.mapValue?.fields ?? {});
  const main = photos.find((p) => p.isPrimary?.booleanValue) ?? photos[0];
  const url = new URL("/shop/product.html", website); // the link the store's own product cards use
  url.searchParams.set("id", id);

  return {
    id, name, price, addedAt, url: url.href,
    brand: text(f.brand) ?? "", size: text(f.size) ?? "", condition: text(f.condition) ?? "",
    originalPrice: dollars(f.originalPrice), image: text(main?.url),
  };
}

/**
 * The store's active listings, newest first, read the way its own pages read them:
 * with Firebase's public web key, under the store's security rules. So it sees what any
 * visitor sees, and it can't change anything.
 */
export async function activeListings(
  source: StoreSource, now: Date, fetchFn: typeof fetch = timeLimitedFetch(STORE_TIMEOUT_MS),
): Promise<Listing[]> {
  const project = encodeURIComponent(source.projectId);
  const res = await fetchFn(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runQuery?key=${encodeURIComponent(source.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "listings" }],
          where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "active" } } },
          orderBy: [{ field: { fieldPath: "createdAt" }, direction: "DESCENDING" }],
          limit: MAX_LISTINGS,
        },
      }),
    },
  );
  // The address carries the key, so the error names only the status.
  if (!res.ok) throw new Error(`Store: couldn't read listings (HTTP ${res.status})`);
  const rows = (await res.json()) as Array<{ document?: Doc }>;
  return rows.flatMap((r) => (r.document ? toListing(r.document, source.website, now) ?? [] : []));
}

/** What's worth a newsletter: what's new this past week, and the biggest markdowns under retail. */
export function weeklyHighlights(listings: Listing[], now: Date) {
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const justDropped = listings.filter((l) => Date.parse(l.addedAt) > weekAgo).slice(0, JUST_DROPPED);
  const shown = new Set(justDropped.map((l) => l.id)); // each product appears once
  const percentOff = (l: Listing) => 1 - l.price / l.originalPrice!;
  const belowRetail = listings
    .filter((l) => !shown.has(l.id) && l.originalPrice !== null && l.price < l.originalPrice)
    .sort((a, b) => percentOff(b) - percentOff(a))
    .slice(0, BELOW_RETAIL);
  return { justDropped, belowRetail };
}
