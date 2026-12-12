import type { MemoryQueueStore } from "./store/memoryStore.js";

/**
 * Sample drafts for the week of Sunday Nov 29, 2026, so the Queue page has
 * something real-shaped to show before any agent exists. Each one goes
 * through addDraft, so a sample that breaks the schema fails at startup.
 */
const WEEK = "2026-11-29";
const fakeHash = (c: string) => c.repeat(64);

export async function seed(store: MemoryQueueStore): Promise<void> {
  const drafts: unknown[] = [
    {
      weekOf: WEEK, agent: "social", channel: "instagram",
      scheduledFor: "2026-11-30T18:00:00-06:00",
      content: {
        kind: "post",
        caption: "Founding Sellers pay 0% seller fees on their first $10K in 2027 sales. List by Dec 31 to lock it in.",
        hashtags: ["#sneakers", "#resell", "#hexxo"],
        link: "https://hexxo.store/sell?utm_source=instagram&utm_medium=social&utm_campaign=founding_seller",
        picture: { layout: "statement", theme: "red", label: "Founding sellers", headline: "0% fees on your first $10K of 2027 sales", subline: "List by Dec 31 to lock it in." },
      },
    },
    {
      weekOf: WEEK, agent: "video", channel: "tiktok",
      scheduledFor: "2026-12-01T19:00:00-06:00",
      content: {
        kind: "clip",
        caption: "How QuickCheck works in 30 seconds",
        hashtags: ["#legitcheck", "#sneakertok"],
        hook: "Is your pair real? Here's what we look at first.",
        onScreenText: ["Step 1: tag", "Step 2: stitching", "Step 3: box label"],
      },
      media: [{ position: 0, kind: "video", storagePath: "samples/quickcheck.mp4", sha256: fakeHash("b") }],
    },
    {
      weekOf: WEEK, agent: "social", channel: "x",
      scheduledFor: "2026-12-01T12:00:00-06:00",
      content: { kind: "post", caption: "New drops on Hexxo this week: Jordan 4 Bred, Dunk Low Panda, and more. hexxo.store" },
    },
    {
      weekOf: WEEK, agent: "social", channel: "linkedin",
      scheduledFor: "2026-12-02T09:00:00-06:00",
      content: {
        kind: "post",
        caption: "Building Hexxo in public, week 12: 200+ listings, and why buyer conversion is our focus through Dec 31.",
      },
    },
    {
      weekOf: WEEK, agent: "email", channel: "email",
      scheduledFor: "2026-12-01T10:00:00-06:00",
      content: {
        kind: "email",
        subject: "30 days left to sell fee-free in 2027",
        preheader: "Founding Seller spots close Dec 31",
        html: "<p>List one item by Dec 31 and pay 0% seller fees on your first $10K in 2027 sales.</p>",
        text: "List one item by Dec 31 and pay 0% seller fees on your first $10K in 2027 sales.",
        segment: "signups-no-listing",
      },
    },
    {
      weekOf: WEEK, agent: "community", channel: "gmail",
      scheduledFor: "2026-12-02T11:00:00-06:00",
      content: {
        kind: "outreach",
        to: "partner@example.com",
        subject: "Hexxo x your shop: commission on every referral",
        body: "Hi, we run Hexxo, a sneaker marketplace in Fort Worth. Would you be open to a QR code at your counter?",
      },
    },
    {
      weekOf: WEEK, agent: "community", channel: "reddit",
      scheduledFor: "2026-12-03T14:00:00-06:00",
      content: {
        kind: "reddit_reply",
        subreddit: "r/Sneakers",
        threadUrl: "https://www.reddit.com/r/Sneakers/comments/example",
        body: "Check the size tag font and the stitching on the heel tab first; those are the fastest tells.",
      },
    },
    {
      weekOf: WEEK, agent: "social", channel: "threads",
      scheduledFor: "2026-12-03T17:00:00-06:00",
      content: { kind: "post", caption: "What's the one pair you'd never sell? Wrong answers only." },
    },
  ];
  for (const d of drafts) await store.addDraft(d);
}
