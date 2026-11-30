import Anthropic from "@anthropic-ai/sdk";
import { BUSINESS } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { draftSocialWeek, nextSunday } from "./social.js";
import { draftNewsletter, newsletterWeek, SEGMENT, WRITE_DAY } from "./newsletter.js";
import { activeListings, weeklyHighlights, type StoreSource } from "./storeListings.js";

/** How often the server checks whether it's time to write. Hourly, so a failed try costs one call an hour, not one a minute. */
export const WRITER_CHECK_MS = 60 * 60_000;

const weekdayIn = (timeZone: string, now: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now);

/**
 * The week to write now, or null. Only on Sunday in the business's timezone, and only
 * if that week has no social posts at all. Rejected ones count too: after you reject a
 * batch, redrafting is your call (`npm run draft:social`), not a paid surprise.
 */
// shortcut: check-then-write, so two servers running at once could both draft the same week; make it atomic if we ever run more than one.
export async function weekToDraft(store: QueueStore, now: Date, timeZone: string): Promise<string | null> {
  if (weekdayIn(timeZone, now) !== "Sunday") return null;
  const weekOf = nextSunday(now, timeZone);
  const written = (await store.list({ weekOf })).some((i) => i.agent === "social");
  return written ? null : weekOf;
}

/** The newsletter's week to write now, or null. Same rules as the posts, on Wednesday. */
export async function newsletterToDraft(store: QueueStore, now: Date, timeZone: string): Promise<string | null> {
  if (weekdayIn(timeZone, now) !== WRITE_DAY) return null;
  const weekOf = newsletterWeek(now, timeZone);
  const written = (await store.list({ weekOf })).some((i) => i.content.kind === "email" && i.content.segment === SEGMENT);
  return written ? null : weekOf;
}

/**
 * Writes each week's posts on Sunday and, with the store's settings, the newsletter on
 * Wednesday. It runs on its own timer, apart from the posting timer, so a slow Claude call
 * never holds up a post. Checking every hour (instead of at one set time) means a server
 * that was off at midnight still writes once it's back on the day.
 */
export function startWeeklyWriter(store: QueueStore, storeSource: StoreSource | null): void {
  const client = new Anthropic();
  const run = async () => {
    const now = new Date();
    // Two separate tries, so a problem with one (Claude, Supabase, the store) never stops the other.
    try {
      const weekOf = await weekToDraft(store, now, BUSINESS.timezone);
      if (weekOf) {
        const { saved, skipped } = await draftSocialWeek(store, client, weekOf, BUSINESS);
        console.log(`Writer: ${saved.length} drafts for the week of ${weekOf} are waiting for you`);
        for (const reason of skipped) console.log(`Writer: skipped ${reason}`);
      }
    } catch (e) {
      console.error("Writer: run failed, trying again in an hour", e);
    }
    try {
      const weekOf = storeSource && (await newsletterToDraft(store, now, BUSINESS.timezone));
      if (storeSource && weekOf) {
        const highlights = weeklyHighlights(await activeListings(storeSource, now), now);
        const result = await draftNewsletter(store, client, weekOf, BUSINESS, highlights);
        // With nothing new, it looks again next hour, so something listed later on Wednesday still makes it.
        console.log(result
          ? `Newsletter: the draft for ${result.item.scheduledFor} is waiting for you`
          : "Newsletter: nothing new listed this week yet, looking again in an hour");
      }
    } catch (e) {
      console.error("Newsletter: run failed, trying again in an hour", e);
    }
    setTimeout(run, WRITER_CHECK_MS);
  };
  void run();
}
