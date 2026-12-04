import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CAPTION_LIMITS, DAYS, type Business, type QueueItem } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";

/** What the writers know about the business. Edit socialBrief.md to change it; no code change needed. */
export const BRIEF = readFileSync(new URL("./socialBrief.md", import.meta.url), "utf8");

/**
 * Room the link takes in a post, plus the blank lines around the hashtags. X counts any
 * link as 23 characters; Threads counts every character of it, tracking tags included.
 */
export const linkRoom = (channel: string, link: string) => (channel === "x" ? 23 : link.length) + 4;

const PostsSchema = z.object({
  posts: z.array(z.object({ slot: z.number(), caption: z.string(), hashtags: z.array(z.string()) })),
});

/** A link with tracking tags, so a sale can be traced back to the post or email that brought the buyer. */
export function trackedLink(website: string, channel: string, weekOf: string, medium = "social"): string {
  const url = new URL(website); // copes with a trailing slash, a path, or tags the link already has
  url.searchParams.set("utm_source", channel);
  url.searchParams.set("utm_medium", medium);
  url.searchParams.set("utm_campaign", `week-${weekOf}`);
  return url.href;
}

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** How far a timezone is from UTC at one moment, like "-06:00". */
function offsetAt(moment: number, timeZone: string): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(moment).find((p) => p.type === "timeZoneName")!.value; // "GMT-06:00", or just "GMT" at zero
  return name === "GMT" ? "+00:00" : name.slice(3);
}

/**
 * A clock time in a timezone as a full timestamp: ("2026-12-01", "12:00", "America/Chicago")
 * gives "2026-12-01T12:00:00-06:00". The offset depends on the moment, which depends on
 * the offset, so it's looked up twice: a first guess, then at the moment that guess gives.
 * The second look fixes the guess on daylight-saving switch days.
 */
export function localTime(date: string, time: string, timeZone: string): string {
  const guess = offsetAt(Date.parse(`${date}T${time}:00Z`), timeZone);
  const offset = offsetAt(Date.parse(`${date}T${time}:00${guess}`), timeZone);
  return `${date}T${time}:00${offset}`;
}

/** The Sunday that names the next batch: today if it's Sunday in that timezone, otherwise the coming Sunday. */
export function nextSunday(now: Date, timeZone: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now); // YYYY-MM-DD
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, (7 - weekday) % 7);
}

/**
 * Asks Claude for one week of X and Threads posts and saves them as pending
 * drafts for the owner. Each post goes through addDraft, the same checks as
 * any agent's draft, so one bad post is skipped rather than saved.
 */
export async function draftSocialWeek(store: QueueStore, client: Anthropic, weekOf: string, business: Business) {
  const existing = (await store.list({ weekOf })).filter((i) => i.agent === "social" && i.status !== "rejected");
  if (existing.length > 0) {
    throw new Error(`The week of ${weekOf} already has ${existing.length} social drafts. Reject them to draft again.`);
  }

  const slots = business.weeklyPosts.map((p, i) => {
    const date = addDays(weekOf, DAYS.indexOf(p.day) + 1);
    const link = trackedLink(business.website, p.channel, weekOf);
    return { slot: i + 1, channel: p.channel, date, link, maxChars: CAPTION_LIMITS[p.channel]! - linkRoom(p.channel, link) };
  });
  const dayName = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });

  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if this model declines, the API retries on a fallback model in the same call
    output_config: { effort: "medium", format: betaZodOutputFormat(PostsSchema) },
    system: BRIEF,
    messages: [{
      role: "user",
      content: [
        `Write this week's posts for ${business.name}, one per slot:`,
        ...slots.map((s) => `- Slot ${s.slot}: ${s.channel === "x" ? "X" : "Threads"}, ${dayName(s.date)}. Caption plus hashtags at most ${s.maxChars} characters.`),
        ``,
        `Use a different angle for each post. Give each post 0 to 3 hashtags, each one word with no spaces, like #sneakers.`,
        `Leave links out of the captions: a link to ${business.website} is added to every post automatically.`,
        `Return every slot exactly once.`,
      ].join("\n"),
    }],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Claude didn't return posts (stop reason: ${response.stop_reason})`);
  }

  const saved: QueueItem[] = [];
  const skipped: string[] = [];
  for (const s of slots) {
    const post = response.parsed_output.posts.find((p) => p.slot === s.slot);
    if (!post) {
      skipped.push(`Slot ${s.slot}: Claude didn't write it`);
      continue;
    }
    try {
      saved.push(await store.addDraft({
        weekOf, agent: "social", channel: s.channel, scheduledFor: localTime(s.date, business.postTime, business.timezone),
        content: {
          // Claude sometimes leaves off the "#"; a tag without it would be pasted as a plain word.
          kind: "post", caption: post.caption, hashtags: post.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)),
          link: s.link,
        },
      }));
    } catch (e) {
      skipped.push(`Slot ${s.slot}: ${e instanceof z.ZodError ? z.prettifyError(e) : String(e)}`);
    }
  }
  return { saved, skipped, usage: response.usage };
}
