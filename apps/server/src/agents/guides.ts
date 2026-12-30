import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DAYS, type Business, type Content, type QueueItem } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { escape } from "./newsletterHtml.js";
import { addDays, briefFor, localTime } from "./social.js";

// shortcut: fixed here, like the newsletter's day. Saturday gives you all week to read it: it's longer than a post.
export const GUIDE_DAY: (typeof DAYS)[number] = "Saturday";
export const GUIDE_TIME = "10:00";

/** Claude writes only words. The HTML is built here from them, so a page can't carry a script or a made-up link. */
export const GuideSchema = z.object({
  title: z.string(), metaDescription: z.string(), intro: z.string(),
  sections: z.array(z.object({ heading: z.string(), paragraphs: z.array(z.string()), bullets: z.array(z.string()) })),
});

/** What every guide sticks to, for a new one and for an Edit. */
export const guideRules = (name: string) => [
  `title: at most 60 characters, using the words people search for. metaDescription: at most 150 characters, what Google shows under the title.`,
  `intro: answer the question directly in 2 or 3 sentences, for someone who reads nothing else.`,
  `sections: 3 to 6, each with a short heading, then paragraphs, then bullets where a list is clearer (otherwise leave bullets empty). 500 to 900 words in all.`,
  `Plain text only: no links, no HTML, no markdown. The site adds its own links.`,
  `Anything about ${name} comes only from the facts you were given. For the rest, you can use everyday advice that any experienced buyer or seller would agree with. Leave out anything you aren't sure of.`,
  `No prices, statistics, laws, other companies' fees or names of other shops. Never say a check at home proves an item is real.`,
  `The page stays up for months: leave out offers that end, and words like "new", "now" or "this year".`,
  `Mention ${name} only where it helps the reader, at most twice.`,
];

/** The page's title, description and body, ready for the site. */
export function guideContent(path: string, { title, metaDescription, intro, sections }: z.infer<typeof GuideSchema>): Content {
  const p = (text: string) => `<p>${escape(text.trim())}</p>`;
  const html = [
    p(intro),
    ...sections.flatMap((s) => [
      `<h2>${escape(s.heading.trim())}</h2>`,
      ...s.paragraphs.map(p),
      ...(s.bullets.length > 0 ? [`<ul>${s.bullets.map((b) => `<li>${escape(b.trim())}</li>`).join("")}</ul>`] : []),
    ]),
  ].join("\n");
  return { kind: "page", path, title: title.trim(), metaDescription: metaDescription.trim(), html };
}

/**
 * Asks Claude for one guide: a page for the site that answers something people search for.
 * It's saved as a pending draft for Saturday. Guides you already have, or turned down,
 * are listed so it picks another question.
 */
export async function draftGuide(store: QueueStore, client: Anthropic, weekOf: string, business: Business): Promise<QueueItem> {
  const pages = (await store.list({ kind: "page" })).flatMap((i) => (i.content.kind === "page" && i.status !== "expired" ? [i.content] : []));

  const date = addDays(weekOf, DAYS.indexOf(GUIDE_DAY) + 1);
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if this model declines, the API retries on a fallback model in the same call
    output_config: { effort: "medium", format: betaZodOutputFormat(GuideSchema.extend({ slug: z.string() })) },
    system: await briefFor(store, date),
    messages: [{
      role: "user",
      content: [
        `This time you're writing a guide for ${business.name}'s website, not a social post: one page that answers one question people type into Google. The same facts and voice apply.`,
        `Pick the question. Use the first guide topic in your notes that isn't taken yet. If they're all taken, pick another question a buyer or seller would search for and ${business.name} can honestly help with.`,
        `Taken (already written, or turned down by the owner):`,
        ...(pages.length > 0 ? pages.map((c) => `- ${c.title}`) : ["- none yet"]),
        ``,
        `Write it like this:`,
        `- slug: the page's address, 3 to 6 lowercase words joined by dashes, like how-to-clean-sneakers.`,
        ...guideRules(business.name).map((r) => `- ${r}`),
      ].join("\n"),
    }],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Claude didn't return a guide (stop reason: ${response.stop_reason})`);
  }
  const { slug, ...words } = response.parsed_output;
  const path = `/guides/${slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  // Two pages at one address would replace each other on the site.
  if (path === "/guides/" || pages.some((c) => c.path === path)) throw new Error(`The new guide's address, ${path}, is empty or already taken`);

  return store.addDraft({
    weekOf, agent: "seo_geo", channel: "site",
    scheduledFor: localTime(date, GUIDE_TIME, business.timezone),
    content: guideContent(path, words),
  });
}
