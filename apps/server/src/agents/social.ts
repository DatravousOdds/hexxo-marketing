import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { CAPTION_LIMITS, DAYS, LAYOUTS, THEMES, type Business, type PictureSchema, type QueueItem } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";

// Voice and rules, which are yours to decide. What's true right now comes from the store's facts instead.
const BRIEF = readFileSync(new URL("./socialBrief.md", import.meta.url), "utf8");

/**
 * What every writer is told: socialBrief.md with the business's facts filled in. `from` is the first
 * day (YYYY-MM-DD) the draft could go out: anything that ends before it is left out. A week's posts share
 * one request, so a promotion ending midweek stays in, with its last day, for the posts up to then.
 */
export async function briefFor(store: QueueStore, from: string): Promise<string> {
  const facts = (await store.facts()).filter((f) => f.lastDay === null || f.lastDay >= from);
  // With nothing to go on, Claude would have to make things up.
  if (facts.length === 0) throw new Error("There are no current facts about the business. Add some to business_facts in Supabase.");
  const lines = facts.map((f) =>
    `- ${f.fact}${f.lastDay ? ` (Last day: ${f.lastDay}. Never mention this in anything that goes out after that day.)` : ""}`);
  return BRIEF.replace("{{facts}}", () => lines.join("\n")); // a function, so a "$" in a fact stays as typed
}

/**
 * Room the link takes in a post, plus the blank lines around the hashtags. X counts any
 * link as 23 characters; Threads and LinkedIn count every character of it, tracking tags included.
 */
export const linkRoom = (channel: string, link: string) => (channel === "x" ? 23 : link.length) + 4;

/**
 * A picture as Claude gives it: every field present, "" for none. Loose on purpose: the real
 * limits are checked per post when it's saved, so one picture that breaks them skips that post,
 * not the whole week.
 */
export const PictureOutSchema = z.object({
  layout: z.enum(LAYOUTS), theme: z.enum(THEMES),
  label: z.string(), headline: z.string(), subline: z.string(), points: z.array(z.string()),
});

/** What Claude is told about the picture, for new posts and for rewrites. Limits match PictureSchema. */
export const PICTURE_RULES = [
  `picture: the words and look of the post's picture. Short and bold: the caption carries the detail.`,
  `  layout: "statement" (logo, one big line; for news and offers), "centered" (big logo; for brand moments) or "tip" (tag, headline, 1 to 3 numbered points; for seller and buyer tips).`,
  `  theme: "red", "black" or "white". Vary it across the week.`,
  `  headline: at most 60 characters. subline: one line under it, at most 110, or "". label: a small tag like "SELLER TIP", at most 24, or "".`,
  `  points: for "tip" only, 1 to 3, each at most 60 characters. Otherwise [].`,
  `  No emoji anywhere in the picture: it can't show them.`,
];

/** Claude's picture as a post keeps it: empty fields left out, and points only on a tip, so the alt text matches what's drawn. */
export const toPicture = (p: z.infer<typeof PictureOutSchema>): z.output<typeof PictureSchema> => ({
  layout: p.layout, theme: p.theme, headline: p.headline,
  ...(p.label.trim() && { label: p.label }),
  ...(p.subline.trim() && { subline: p.subline }),
  points: p.layout === "tip" ? p.points : [],
});

/** How each network is named to Claude. Keyed by the plan's list, so a new network can't be left unnamed. */
const CHANNEL_NAME: Record<Business["weeklyPosts"][number]["channel"], string> = { x: "X", threads: "Threads", instagram: "Instagram", linkedin: "LinkedIn" };

/** The networks where some posts get a picture and some don't, so the feed doesn't look the same every time. */
// shortcut: Threads stays text-only until its pictures have a public link; add it here once threads.ts can send one.
const MIXED: ReadonlySet<string> = new Set(["x", "linkedin"]);

/**
 * Which slots get a picture this week: every Instagram one (it won't take a post without), and a
 * random half of the mixed ones. Half of the group, not a coin flip per post, so two or more posts
 * never all look alike. The random part rounds an odd group up or down, so a lone post is a coin flip.
 */
export function pickPictured(slots: { slot: number; channel: string }[], random: () => number = Math.random): Set<number> {
  const mixed = slots.filter((s) => MIXED.has(s.channel))
    .map((s) => ({ slot: s.slot, order: random() })).sort((a, b) => a.order - b.order);
  const half = Math.floor(mixed.length / 2 + random());
  return new Set([...slots.filter((s) => s.channel === "instagram"), ...mixed.slice(0, half)].map((s) => s.slot));
}

const PostsSchema = z.object({
  posts: z.array(z.object({
    slot: z.number(), caption: z.string(), hashtags: z.array(z.string()),
    picture: PictureOutSchema.nullable(), // null on a text-only post
  })),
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
 * Asks Claude for one week of X, Threads, Instagram and LinkedIn posts and saves them as pending
 * drafts for the owner. Each post goes through addDraft, the same checks as
 * any agent's draft, so one bad post is skipped rather than saved.
 */
export async function draftSocialWeek(store: QueueStore, client: Anthropic, weekOf: string, business: Business, random = Math.random) {
  const existing = (await store.list({ weekOf })).filter((i) => i.agent === "social" && i.status !== "rejected");
  if (existing.length > 0) {
    throw new Error(`The week of ${weekOf} already has ${existing.length} social drafts. Reject them to draft again.`);
  }

  const slots = business.weeklyPosts.map((p, i) => {
    const date = addDays(weekOf, DAYS.indexOf(p.day) + 1);
    const link = trackedLink(business.website, p.channel, weekOf);
    return { slot: i + 1, channel: p.channel, date, link, maxChars: CAPTION_LIMITS[p.channel]! - linkRoom(p.channel, link) };
  });
  const pictured = pickPictured(slots, random);
  const dayName = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });

  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if this model declines, the API retries on a fallback model in the same call
    output_config: { effort: "medium", format: betaZodOutputFormat(PostsSchema) },
    system: await briefFor(store, addDays(weekOf, 1)),
    messages: [{
      role: "user",
      content: [
        `Write this week's posts for ${business.name}, one per slot:`,
        ...slots.map((s) => `- Slot ${s.slot}: ${CHANNEL_NAME[s.channel]}, ${dayName(s.date)}. Caption plus hashtags at most ${s.maxChars} characters. ${pictured.has(s.slot) ? "With a picture" : "Text only"}.`),
        ``,
        ...(pictured.size > 0
          ? [`Every slot marked "With a picture" needs one that fits its caption. On a "Text only" slot, picture is null and the caption stands on its own.`, ...PICTURE_RULES, ``]
          : [`Every post's picture is null.`, ``]),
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
    if (pictured.has(s.slot) && !post.picture) { // Edit can only change a picture that's there, so none means skip
      skipped.push(`Slot ${s.slot}: this ${CHANNEL_NAME[s.channel]} post needs a picture, and Claude didn't make one`);
      continue;
    }
    try {
      saved.push(await store.addDraft({
        weekOf, agent: "social", channel: s.channel, scheduledFor: localTime(s.date, business.postTime, business.timezone),
        content: {
          // Claude sometimes leaves off the "#"; a tag without it would be pasted as a plain word.
          kind: "post", caption: post.caption, hashtags: post.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)),
          link: s.link,
          ...(pictured.has(s.slot) && post.picture && { picture: toPicture(post.picture) }),
        },
      }));
    } catch (e) {
      skipped.push(`Slot ${s.slot}: ${e instanceof z.ZodError ? z.prettifyError(e) : String(e)}`);
    }
  }
  return { saved, skipped, usage: response.usage };
}
