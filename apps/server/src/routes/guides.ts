import type { QueueStore } from "../store/queueStore.js";

/** What the store needs to show one guide. Nothing else about the item leaves the server. */
export type LiveGuide = { path: string; title: string; metaDescription: string; html: string; postedAt: string };

/**
 * Guides that are live on the store, newest first. Only posted ones: a draft, or
 * one you haven't approved, never shows up here.
 */
// shortcut: the whole list every time, which is fine for one guide a week. Page it past a few hundred guides.
// shortcut: a live guide stays up; there's no "take it down" yet. Add a status for it if you need one.
export async function liveGuides(store: QueueStore): Promise<LiveGuide[]> {
  const posted = await store.list({ kind: "page", status: "posted" });
  return posted
    .flatMap((i) => (i.content.kind === "page" && i.postedAt ? [{
      path: i.content.path, title: i.content.title, metaDescription: i.content.metaDescription, html: i.content.html, postedAt: i.postedAt,
    }] : []))
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt));
}
