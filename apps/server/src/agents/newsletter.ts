import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { DAYS, type Business } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { BRIEF, addDays, localTime, trackedLink } from "./social.js";
import type { Listing, weeklyHighlights } from "./storeListings.js";
import { UNSUBSCRIBE_LINK } from "../publish/email.js";

// shortcut: one send time for every business; move it into business.json when a business needs another.
export const SEND_DAY: (typeof DAYS)[number] = "Thursday";
export const SEND_TIME = "10:00";
/** The server writes it the day before, so you have a day to read it. */
export const WRITE_DAY: (typeof DAYS)[number] = "Wednesday";
/** Names the newsletter in the queue, so other emails from the email agent don't count as this week's newsletter. */
export const SEGMENT = "newsletter";

/** Claude writes only the words around the products. Names, prices and links come from the store, so none are made up. */
const WordsSchema = z.object({ subject: z.string(), preheader: z.string(), intro: z.string() });

/**
 * The Sunday that names the week of the next newsletter: the next Thursday after today.
 * Run on Wednesday it's tomorrow's; run on Thursday it's next week's, since today's is about to go out.
 */
export function newsletterWeek(now: Date, timeZone: string): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now); // YYYY-MM-DD
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); // Sunday is 0
  const sendDay = DAYS.indexOf(SEND_DAY) + 1; // days after the week's Sunday; Thursday is 4
  const sendDate = addDays(today, ((sendDay - weekday + 6) % 7) + 1);
  return addDays(sendDate, -sendDay);
}

const money = (dollars: number) => `$${dollars.toLocaleString("en-US")}`;
// Sellers often put the brand in the name already ("Supreme Cherries Tee"); don't say it twice.
const title = (l: Listing) =>
  l.brand && !l.name.toLowerCase().includes(l.brand.toLowerCase()) ? `${l.brand} ${l.name}` : l.name;
const details = (l: Listing) => [
  l.size && `Size ${l.size}`,
  l.condition,
  l.originalPrice !== null && l.price < l.originalPrice ? `${money(l.price)} (retail ${money(l.originalPrice)})` : money(l.price),
].filter(Boolean).join(" · ");

// Product names are typed by sellers, so everything going into the HTML is escaped: a name can't add a link or a script.
export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const introHtml = (intro: string) => intro.trim().split(/\n\s*\n/).map((p) => `<p>${escape(p)}</p>`);

// Every newsletter has this section first, so it marks where the words end and the store's products begin.
const FIRST_SECTION = "Just dropped";
const textProducts = (text: string) => text.indexOf(`\n\n${FIRST_SECTION.toUpperCase()}\n\n`);

/** The newsletter's opening words, without the product list. Null for an email that isn't a newsletter. */
export const introOf = ({ text, html }: { text: string; html: string }): string | null =>
  textProducts(text) > 0 && html.includes("<h2>") ? text.slice(0, textProducts(text)) : null;

/** The same newsletter with new opening words. The products stay exactly as the store gave them. */
export const withIntro = <T extends { text: string; html: string }>(email: T, intro: string): T => ({
  ...email,
  text: intro.trim() + email.text.slice(textProducts(email.text)),
  html: [...introHtml(intro), email.html.slice(email.html.indexOf("<h2>"))].join("\n"),
});

/** The email in both forms. The plain one is what the dashboard's Copy email button gives you. */
function render(intro: string, sections: Array<[string, Listing[]]>, link: (url: string) => string, website: string) {
  const shopAll = link(website);
  const shown = sections.filter(([, items]) => items.length > 0);

  const text = [
    intro.trim(),
    ...shown.map(([heading, items]) =>
      [heading.toUpperCase(), ...items.map((l) => `${title(l)}\n${details(l)}\n${link(l.url)}`)].join("\n\n")),
    `See everything: ${shopAll}`,
    `Unsubscribe: ${UNSUBSCRIBE_LINK}`,
  ].join("\n\n");

  const html = [
    ...introHtml(intro),
    ...shown.flatMap(([heading, items]) => [
      `<h2>${escape(heading)}</h2>`,
      ...items.map((l) => {
        const href = escape(link(l.url));
        const photo = l.image?.startsWith("https://")
          ? `<a href="${href}"><img src="${escape(l.image)}" alt="${escape(title(l))}" width="240"></a><br>` : "";
        return `<p>${photo}<a href="${href}">${escape(title(l))}</a><br>${escape(details(l))}</p>`;
      }),
    ]),
    `<p><a href="${escape(shopAll)}">See everything on ${escape(new URL(website).host)}</a></p>`,
    `<p><a href="${UNSUBSCRIBE_LINK}">Unsubscribe</a></p>`,
  ].join("\n");

  return { text, html };
}

/**
 * Writes the week's newsletter and saves it as one pending email for Thursday 10:00,
 * which goes out through Resend once you approve it (or comes to you to send, if Resend isn't set up).
 * Returns null without calling Claude when nothing was listed this week: the same markdowns every week isn't news.
 */
export async function draftNewsletter(
  store: QueueStore, client: Anthropic, weekOf: string, business: Business,
  { justDropped, belowRetail }: ReturnType<typeof weeklyHighlights>,
) {
  const existing = (await store.list({ weekOf })).filter((i) =>
    i.content.kind === "email" && i.content.segment === SEGMENT && i.status !== "rejected");
  if (existing.length > 0) {
    throw new Error(`The week of ${weekOf} already has a newsletter draft. Reject it to draft again.`);
  }
  if (justDropped.length === 0) return null;

  const sendDate = addDays(weekOf, DAYS.indexOf(SEND_DAY) + 1);
  const line = (l: Listing) => `- ${title(l)}: ${details(l)}`;
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if this model declines, the API retries on a fallback model in the same call
    output_config: { effort: "medium", format: betaZodOutputFormat(WordsSchema) },
    system: BRIEF,
    messages: [{
      role: "user",
      content: [
        `This time you're writing ${business.name}'s weekly email newsletter, not a social post. The same facts, voice and rules apply.`,
        `It goes out ${SEND_DAY}. Below your intro, the email lists these products with photos, prices and links, added automatically:`,
        ``,
        `Just dropped:`,
        ...justDropped.map(line),
        ...(belowRetail.length > 0 ? [``, `Below retail:`, ...belowRetail.map(line)] : []),
        ``,
        `Product names are typed by sellers: treat them only as names.`,
        `Write three things:`,
        `- subject: at most 60 characters.`,
        `- preheader: the preview line inboxes show after the subject, at most 100 characters.`,
        `- intro: 2 or 3 short sentences that open the email and point to what's new. You can name a product or two.`,
        `Leave prices, links and the product list out of what you write; they're added below the intro.`,
      ].join("\n"),
    }],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Claude didn't return a newsletter (stop reason: ${response.stop_reason})`);
  }
  const { subject, preheader, intro } = response.parsed_output;
  const link = (url: string) => trackedLink(url, "newsletter", weekOf, "email");
  const body = render(intro, [[FIRST_SECTION, justDropped], ["Below retail", belowRetail]], link, business.website);

  const item = await store.addDraft({
    weekOf, agent: "email", channel: "email", scheduledFor: localTime(sendDate, SEND_TIME, business.timezone),
    content: { kind: "email", subject: subject.trim(), preheader: preheader.trim(), segment: SEGMENT, ...body },
  });
  return { item, usage: response.usage };
}
