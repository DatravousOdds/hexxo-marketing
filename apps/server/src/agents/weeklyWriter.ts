import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { BUSINESS, type Agent, type WriterLine, type WriterStatus } from "@hexxo/shared";
import type { Notify } from "../notify.js";
import type { QueueStore } from "../store/queueStore.js";
import { draftSocialWeek, nextSunday } from "./social.js";
import { draftNewsletter, newsletterWeek, SEGMENT, SEND_DAY, WRITE_DAY } from "./newsletter.js";
import { activeListings, weeklyHighlights, type StoreSource } from "./storeListings.js";
import type { SmallPhoto } from "./newsletterPhotos.js";
import { draftVideoWeek, VIDEO_DAYS } from "./videos.js";
import { draftGuide } from "./guides.js";

/** How often the server checks whether it's time to write. Hourly, so a failed try costs one call an hour, not one a minute. */
export const WRITER_CHECK_MS = 60 * 60_000;

const weekdayIn = (timeZone: string, now: Date) =>
  new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now);

/**
 * The week to write now, or null. Only on Sunday in the business's timezone, and only
 * if that week has nothing from this writer (posts, video scripts, or the guide). Rejected ones count
 * too: after you reject a batch, redrafting is your call (`npm run draft:social`), not a paid surprise.
 */
// shortcut: check-then-write, so two servers running at once could both draft the same week; make it atomic if we ever run more than one.
export async function weekToDraft(store: QueueStore, now: Date, timeZone: string, agent: Agent = "social"): Promise<string | null> {
  if (weekdayIn(timeZone, now) !== "Sunday") return null;
  const weekOf = nextSunday(now, timeZone);
  const written = (await store.list({ weekOf })).some((i) => i.agent === agent);
  return written ? null : weekOf;
}

/** The newsletter's week to write now, or null. Same rules as the posts, on Wednesday. */
export async function newsletterToDraft(store: QueueStore, now: Date, timeZone: string): Promise<string | null> {
  if (weekdayIn(timeZone, now) !== WRITE_DAY) return null;
  const weekOf = newsletterWeek(now, timeZone);
  const written = (await store.list({ weekOf })).some((i) => i.content.kind === "email" && i.content.segment === SEGMENT);
  return written ? null : weekOf;
}

/** What the server has, to run the writers. */
export type WriterSetup = { supabase: boolean; claudeKey: boolean; storeSettings: boolean; postalAddress: boolean; resendKey: boolean; storeKey: boolean; online: boolean };

/**
 * Which writers are on, for the dashboard and the start-up log. One that's off names the
 * missing settings and where to add them, so you don't have to dig through Render's logs.
 */
export function writerStatus({ supabase, claudeKey, storeSettings, postalAddress, resendKey, storeKey, online }: WriterSetup): WriterLine[] {
  if (!supabase) {
    const detail = "Runs only when the queue is saved in Supabase.";
    return ["Posts", "Videos", "Guides", "Newsletter", "Newsletter list", "Email pings"].map((name) => ({ name, on: false, detail }));
  }
  const add = (...keys: Array<string | false>) =>
    `Add ${new Intl.ListFormat("en").format(keys.filter((k) => k !== false))} ${online ? "in Render > Environment" : "to apps/server/.env"} to turn it on.`;
  return [
    claudeKey
      ? { name: "Posts", on: true, detail: "Writes next week's posts every Sunday." }
      : { name: "Posts", on: false, detail: add("ANTHROPIC_API_KEY") },
    claudeKey
      ? { name: "Videos", on: true, detail: `Writes next week's ${VIDEO_DAYS.length} video scripts every Sunday.` }
      : { name: "Videos", on: false, detail: add("ANTHROPIC_API_KEY") },
    claudeKey
      ? { name: "Guides", on: true, detail: "Writes one guide for your site every Sunday." }
      : { name: "Guides", on: false, detail: add("ANTHROPIC_API_KEY") },
    claudeKey && storeSettings && postalAddress
      ? { name: "Newsletter", on: true, detail: `Writes ${SEND_DAY}'s newsletter every ${WRITE_DAY}.` }
      : { name: "Newsletter", on: false, detail: add(!claudeKey && "ANTHROPIC_API_KEY", !storeSettings && "STORE_FIREBASE_PROJECT_ID", !storeSettings && "STORE_FIREBASE_API_KEY", !postalAddress && "EMAIL_POSTAL_ADDRESS") },
    storeKey && resendKey
      ? { name: "Newsletter list", on: true, detail: "Copies customers who opted in to emails into your Resend list every hour." }
      : { name: "Newsletter list", on: false, detail: add(!storeKey && "STORE_FIREBASE_SERVICE_ACCOUNT", !resendKey && "RESEND_API_KEY") },
    resendKey
      ? { name: "Email pings", on: true, detail: "Emails you when drafts are ready, when a post needs you, and if one goes wrong." }
      : { name: "Email pings", on: false, detail: add("RESEND_API_KEY") },
  ];
}

/** For each job one check ran: null if it went fine, or why it failed, in words. Jobs that weren't due are left out. */
export type Outcomes = Partial<Record<"Posts" | "Videos" | "Guides" | "Newsletter", string | null>>;
type Problem = NonNullable<WriterStatus["problem"]>;

/** A failure in words for the dashboard: Claude's own reason when it gives one, never a stack trace. */
export function problemText(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Claude rejected the API key. Check ANTHROPIC_API_KEY.";
  if (e instanceof Anthropic.APIError) {
    const reason = (e.error as { error?: { message?: string } } | undefined)?.error?.message;
    return `Claude: ${reason ?? e.message}`;
  }
  return (e instanceof z.ZodError ? z.prettifyError(e) : e instanceof Error ? e.message : String(e)).slice(0, 300);
}

/**
 * One check: writes whatever is due now and sends you one email about all of it. Separate
 * tries, so a problem with one (Claude, Supabase, the store) never stops the others.
 */
export async function writeDueDrafts(
  store: QueueStore, client: Anthropic, storeSource: StoreSource | null, notify: Notify | null, now: Date, smallPhoto?: SmallPhoto,
): Promise<Outcomes> {
  const ready: string[] = [];
  const outcomes: Outcomes = {};
  try {
    const weekOf = await weekToDraft(store, now, BUSINESS.timezone);
    if (weekOf) {
      const { saved, skipped } = await draftSocialWeek(store, client, weekOf, BUSINESS);
      console.log(`Writer: ${saved.length} drafts for the week of ${weekOf} are waiting for you`);
      for (const reason of skipped) console.log(`Writer: skipped ${reason}`);
      if (saved.length > 0) ready.push("next week's posts");
      outcomes.Posts = null;
    }
  } catch (e) {
    console.error("Writer: run failed, trying again in an hour", e);
    outcomes.Posts = problemText(e);
  }
  try {
    const weekOf = await weekToDraft(store, now, BUSINESS.timezone, "video");
    if (weekOf) {
      const { saved, skipped } = await draftVideoWeek(store, client, weekOf, BUSINESS);
      console.log(`Videos: ${saved.length} scripts for the week of ${weekOf} are waiting for you`);
      for (const reason of skipped) console.log(`Videos: skipped ${reason}`);
      if (saved.length > 0) ready.push("next week's video scripts");
      outcomes.Videos = null;
    }
  } catch (e) {
    console.error("Videos: run failed, trying again in an hour", e);
    outcomes.Videos = problemText(e);
  }
  try {
    const weekOf = await weekToDraft(store, now, BUSINESS.timezone, "seo_geo");
    if (weekOf) {
      const { scheduledFor } = await draftGuide(store, client, weekOf, BUSINESS);
      console.log(`Guides: the guide for ${scheduledFor} is waiting for you`);
      ready.push("a guide for your site");
      outcomes.Guides = null;
    }
  } catch (e) {
    console.error("Guides: run failed, trying again in an hour", e);
    outcomes.Guides = problemText(e);
  }
  try {
    const weekOf = storeSource && (await newsletterToDraft(store, now, BUSINESS.timezone));
    if (storeSource && weekOf) {
      const highlights = weeklyHighlights(await activeListings(storeSource, now), now);
      const result = await draftNewsletter(store, client, weekOf, BUSINESS, highlights, undefined, smallPhoto);
      // With nothing new, it looks again next hour, so something listed later on Wednesday still makes it.
      console.log(result
        ? `Newsletter: the draft for ${result.item.scheduledFor} is waiting for you`
        : "Newsletter: nothing new listed this week yet, looking again in an hour");
      if (result) ready.push(`${SEND_DAY}'s newsletter`);
      outcomes.Newsletter = null;
    }
  } catch (e) {
    console.error("Newsletter: run failed, trying again in an hour", e);
    outcomes.Newsletter = problemText(e);
  }
  if (ready.length > 0 && notify) await notify(`Ready to review: ${new Intl.ListFormat("en").format(ready)}`);
  return outcomes;
}

/** Keeps each job's latest failure, and forgets it once that job works again. */
export function remember(problems: Map<string, Problem>, outcomes: Outcomes, now: Date): void {
  for (const [job, failure] of Object.entries(outcomes)) {
    if (failure === null) problems.delete(job);
    else problems.set(job, { at: now.toISOString(), message: failure });
  }
}

/**
 * Runs writeDueDrafts every hour, on its own timer apart from the posting timer, so a slow
 * Claude call never holds up a post. Checking hourly (instead of at one set time) means a
 * server that was off at midnight still writes once it's back on the day.
 */
// shortcut: failures are kept in memory, so a restart (like a deploy) clears them; save them in Supabase if that matters.
export function startWeeklyWriter(
  store: QueueStore, storeSource: StoreSource | null, notify: Notify | null, smallPhoto?: SmallPhoto,
): () => ReadonlyMap<string, Problem> {
  const client = new Anthropic();
  const problems = new Map<string, Problem>();
  const run = async () => {
    const now = new Date();
    remember(problems, await writeDueDrafts(store, client, storeSource, notify, now, smallPhoto), now);
    setTimeout(run, WRITER_CHECK_MS);
  };
  void run();
  return () => problems;
}
