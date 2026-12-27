import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DAYS, type Business, type QueueItem } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { addDays, briefFor, localTime } from "./social.js";

// shortcut: fixed here, like the newsletter's day; move into business.json when a business needs other days.
export const VIDEO_DAYS: ReadonlyArray<(typeof DAYS)[number]> = ["Tuesday", "Friday"];
export const VIDEO_TIME = "19:00";

const ScriptsSchema = z.object({
  scripts: z.array(z.object({
    slot: z.number(), hook: z.string(), shots: z.array(z.string()), onScreenText: z.array(z.string()),
    caption: z.string(), hashtags: z.array(z.string()),
  })),
});

/**
 * Asks Claude for the week's video scripts and saves each as a pending TikTok draft.
 * You film it, post it to TikTok and Instagram Reels, so the draft is just the script.
 * Each one goes through addDraft's checks, so one bad script is skipped rather than saved.
 */
export async function draftVideoWeek(store: QueueStore, client: Anthropic, weekOf: string, business: Business) {
  const existing = (await store.list({ weekOf })).filter((i) => i.agent === "video" && i.status !== "rejected");
  if (existing.length > 0) {
    throw new Error(`The week of ${weekOf} already has ${existing.length} video drafts. Reject them to draft again.`);
  }

  const slots = VIDEO_DAYS.map((day, i) => ({ slot: i + 1, day, date: addDays(weekOf, DAYS.indexOf(day) + 1) }));
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if this model declines, the API retries on a fallback model in the same call
    output_config: { effort: "medium", format: betaZodOutputFormat(ScriptsSchema) },
    system: await briefFor(store, slots[0]!.date),
    messages: [{
      role: "user",
      content: [
        `This time you're writing short video scripts for ${business.name}'s TikTok and Instagram Reels, not a text post. The same facts, voice and rules apply.`,
        `The owner films each one alone on a phone, 15 to 45 seconds long. Write one script per slot:`,
        ...slots.map((s) => `- Slot ${s.slot}: ${s.day}, ${s.date}`),
        ``,
        `For each script:`,
        `- hook: the first line, said or shown in the first 2 seconds.`,
        `- shots: 3 to 6 things to film, in order, each simple enough to film alone with a phone.`,
        `- onScreenText: 0 to 4 short text overlays.`,
        `- caption: at most 150 characters, with no links.`,
        `- hashtags: 0 to 4, each one word with no spaces, like #sneakers.`,
        `Use a different angle for each script. Return every slot exactly once.`,
      ].join("\n"),
    }],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Claude didn't return video scripts (stop reason: ${response.stop_reason})`);
  }

  const saved: QueueItem[] = [];
  const skipped: string[] = [];
  for (const s of slots) {
    const script = response.parsed_output.scripts.find((v) => v.slot === s.slot);
    if (!script) {
      skipped.push(`${s.day}'s video: Claude didn't write it`);
      continue;
    }
    try {
      const { slot: _, hashtags, ...words } = script;
      saved.push(await store.addDraft({
        weekOf, agent: "video", channel: "tiktok", scheduledFor: localTime(s.date, VIDEO_TIME, business.timezone),
        // Claude sometimes leaves off the "#"; a tag without it would be pasted as a plain word.
        content: { kind: "clip", ...words, hashtags: hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)), aiGenerated: false },
      }));
    } catch (e) {
      skipped.push(`${s.day}'s video: ${e instanceof z.ZodError ? z.prettifyError(e) : String(e)}`);
    }
  }
  return { saved, skipped, usage: response.usage };
}
