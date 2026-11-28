import type { Content } from "@hexxo/shared";

/** One title + body per kind, so a card can show any item the same way. */
export function preview(content: Content): { title: string | null; body: string; extra: string | null } {
  switch (content.kind) {
    case "post":
      return { title: null, body: content.caption, extra: content.hashtags.join(" ") || null };
    case "clip":
      return { title: `Hook: ${content.hook}`, body: content.caption, extra: content.hashtags.join(" ") || null };
    case "email":
      return { title: content.subject, body: content.text, extra: `Segment: ${content.segment}` };
    case "outreach":
      return { title: content.subject ?? `To ${content.to}`, body: content.body, extra: `To: ${content.to}` };
    case "reddit_reply":
      return { title: content.title ?? `Reply in ${content.subreddit}`, body: content.body, extra: content.threadUrl ?? null };
    case "page":
      return { title: content.title, body: content.metaDescription, extra: content.path };
    case "ad_proposal":
      return {
        title: `Boost for ${content.durationDays} days`,
        body: content.expectedResult,
        extra: `$${(content.budgetCents / 100).toFixed(2)}`,
      };
  }
}
