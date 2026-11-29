import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CAPTION_LIMITS, type Channel, type QueueItem } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";

/** What the writer knows about Hexxo. Edit socialBrief.md to change it; no code change needed. */
const BRIEF = readFileSync(new URL("./socialBrief.md", import.meta.url), "utf8");

/** The week's posts: weekdays at noon in Fort Worth. Days count from the Sunday that names the week. */
const PLAN: ReadonlyArray<{ day: number; channel: Channel }> = [
  { day: 1, channel: "x" },
  { day: 2, channel: "threads" },
  { day: 3, channel: "x" },
  { day: 4, channel: "threads" },
  { day: 5, channel: "x" },
];

/** Space kept free for the hexxo.store link that goes out with every caption. */
const LINK_ROOM = 30;

const PostsSchema = z.object({
  posts: z.array(z.object({ slot: z.number(), caption: z.string(), hashtags: z.array(z.string()) })),
});

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Noon in Fort Worth on that date, with the right offset whether or not daylight saving is on. */
export function noonCentral(date: string): string {
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${date}T18:00:00Z`))
    .find((p) => p.type === "timeZoneName")!.value.replace("GMT", "");
  return `${date}T12:00:00${offset}`;
}

/** The Sunday that names the next batch: today if it's Sunday in Fort Worth, otherwise the coming Sunday. */
export function nextSunday(now: Date): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now); // YYYY-MM-DD
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, (7 - weekday) % 7);
}

/**
 * Asks Claude for one week of X and Threads posts and saves them as pending
 * drafts for the owner. Each post goes through addDraft, the same checks as
 * any agent's draft, so one bad post is skipped rather than saved.
 */
export async function draftSocialWeek(store: QueueStore, client: Anthropic, weekOf: string) {
  const existing = (await store.list({ weekOf })).filter((i) => i.agent === "social" && i.status !== "rejected");
  if (existing.length > 0) {
    throw new Error(`The week of ${weekOf} already has ${existing.length} social drafts. Reject them to draft again.`);
  }

  const slots = PLAN.map((p, i) => {
    const date = addDays(weekOf, p.day);
    return { slot: i + 1, channel: p.channel, date, maxChars: CAPTION_LIMITS[p.channel]! - LINK_ROOM };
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
        `Write this week's posts for Hexxo, one per slot:`,
        ...slots.map((s) => `- Slot ${s.slot}: ${s.channel === "x" ? "X" : "Threads"}, ${dayName(s.date)}. Caption plus hashtags at most ${s.maxChars} characters.`),
        ``,
        `Use a different angle for each post. Give each post 0 to 3 hashtags, each one word with no spaces, like #sneakers.`,
        `Leave links out of the captions: a hexxo.store link is added to every post automatically.`,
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
        weekOf, agent: "social", channel: s.channel, scheduledFor: noonCentral(s.date),
        content: {
          // Claude sometimes leaves off the "#"; a tag without it would be pasted as a plain word.
          kind: "post", caption: post.caption, hashtags: post.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)),
          link: `https://hexxo.store/?utm_source=${s.channel}&utm_medium=social&utm_campaign=week-${weekOf}`,
        },
      }));
    } catch (e) {
      skipped.push(`Slot ${s.slot}: ${e instanceof z.ZodError ? z.prettifyError(e) : String(e)}`);
    }
  }
  return { saved, skipped, usage: response.usage };
}
