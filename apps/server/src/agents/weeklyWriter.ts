import Anthropic from "@anthropic-ai/sdk";
import { BUSINESS } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { draftSocialWeek, nextSunday } from "./social.js";

/** How often the server checks whether it's time to write. Hourly, so a failed try costs one call an hour, not one a minute. */
export const WRITER_CHECK_MS = 60 * 60_000;

const isSundayIn = (timeZone: string, now: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(now) === "Sun";

/**
 * The week to write now, or null. Only on Sunday in the business's timezone, and only
 * if that week has no social posts at all. Rejected ones count too: after you reject a
 * batch, redrafting is your call (`npm run draft:social`), not a paid surprise.
 */
// shortcut: check-then-write, so two servers running at once could both draft the same week; make it atomic if we ever run more than one.
export async function weekToDraft(store: QueueStore, now: Date, timeZone: string): Promise<string | null> {
  if (!isSundayIn(timeZone, now)) return null;
  const weekOf = nextSunday(now, timeZone);
  const written = (await store.list({ weekOf })).some((i) => i.agent === "social");
  return written ? null : weekOf;
}

/**
 * Writes each week's posts on Sunday. It runs on its own timer, apart from the
 * posting timer, so a slow Claude call never holds up a post. Checking every hour
 * (instead of at one set time) means a server that was off at midnight still
 * writes once it's back on Sunday.
 */
export function startWeeklyWriter(store: QueueStore): void {
  const client = new Anthropic();
  const run = async () => {
    try {
      const weekOf = await weekToDraft(store, new Date(), BUSINESS.timezone);
      if (weekOf) {
        const { saved, skipped } = await draftSocialWeek(store, client, weekOf, BUSINESS);
        console.log(`Writer: ${saved.length} drafts for the week of ${weekOf} are waiting for you`);
        for (const reason of skipped) console.log(`Writer: skipped ${reason}`);
      }
    } catch (e) {
      console.error("Writer: run failed, trying again in an hour", e);
    } finally {
      setTimeout(run, WRITER_CHECK_MS);
    }
  };
  void run();
}
