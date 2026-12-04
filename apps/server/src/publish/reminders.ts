import { BUSINESS, type Channel, type QueueItem } from "@hexxo/shared";
import type { Notify } from "../notify.js";
import type { QueueStore } from "../store/queueStore.js";

/** How long before its time you hear about a post you haven't answered. A noon post reminds you at 9 AM. */
export const REMIND_MS = 3 * 60 * 60_000;

type Reminder = { subject: string; details: string };

const NAMES: Partial<Record<Channel, string>> = { tiktok: "TikTok", linkedin: "LinkedIn" };
const name = (channel: Channel) => NAMES[channel] ?? channel[0]!.toUpperCase() + channel.slice(1);

/** Like: Threads post “Building a sneaker marketplace in…”. One line, because it goes in an email's subject. */
function describe({ channel, content }: QueueItem): string {
  const [what, words] =
    content.kind === "email" ? ["Newsletter", content.subject]
    : content.kind === "page" ? ["Guide", content.title]
    : content.kind === "clip" ? [`${name(channel)} video`, content.hook]
    : [`${name(channel)} post`, "caption" in content ? content.caption : ""];
  const letters = [...words.replace(/\s+/g, " ")]; // whole characters, so an emoji is never cut in half
  return words ? `${what} “${letters.slice(0, 50).join("")}${letters.length > 50 ? "…" : ""}”` : what;
}

/** One email for all of them, so a busy minute isn't a full inbox. */
async function send(notify: Notify, reminders: Reminder[]): Promise<void> {
  if (reminders.length === 0) return;
  const more = reminders.length > 1 ? ` (and ${reminders.length - 1} more)` : "";
  await notify(reminders[0]!.subject + more, reminders.map((r) => `${r.subject}\n${r.details}`).join("\n\n"));
}

/** Tells you about posts that just became yours: to post yourself, or because something went wrong. */
export function remindNeedsYou(notify: Notify, items: QueueItem[]): Promise<void> {
  return send(notify, items.map((i) => i.lastError
    ? { subject: `Needs a look: ${describe(i)}`, details: i.lastError }
    : { subject: `Your turn: ${describe(i)}`, details: "Copy it from your dashboard, then press Mark posted once it's out." }));
}

/** Tells you about posts still waiting for your yes whose reminder time came after `from`, up to `now`. */
export async function remindToApprove(store: QueueStore, notify: Notify, from: Date, now: Date): Promise<void> {
  const waiting = (await store.list({ status: "pending", dueBy: new Date(now.getTime() + REMIND_MS) }))
    .filter((i) => Date.parse(i.scheduledFor) > from.getTime() + REMIND_MS);
  await send(notify, waiting.map((i) => {
    const time = new Date(i.scheduledFor).toLocaleTimeString("en-US", { timeZone: BUSINESS.timezone, hour: "numeric", minute: "2-digit" });
    return { subject: `Approve by ${time}: ${describe(i)}`, details: "If you don't approve it by then, it won't go out." };
  }));
}
