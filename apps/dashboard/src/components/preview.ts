import type { Content } from "@hexxo/shared";

/** Hashtags as they should appear. Older drafts may have them saved without the "#". */
const tags = (hashtags: string[]) => hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

/** What to paste when you post a hand-off item yourself. Includes the tracking link the card doesn't show. */
export function copyText(content: Content): string {
  if (content.kind === "post") {
    return [content.caption, tags(content.hashtags), content.link ?? ""].filter(Boolean).join("\n\n");
  }
  if (content.kind === "clip") {
    // The caption and hashtags you paste when you post. The script is for filming, so it stays on the card.
    return [content.caption, tags(content.hashtags)].filter(Boolean).join("\n\n");
  }
  if (content.kind === "email") {
    // Labelled, since your email tool takes the subject and preview text in their own boxes.
    const header = [`Subject: ${content.subject}`, content.preheader && `Preview text: ${content.preheader}`];
    return [header.filter(Boolean).join("\n"), content.text].join("\n\n");
  }
  return preview(content).body;
}

/** One title + body per kind, so a card can show any item the same way. */
export function preview(content: Content): { title: string | null; body: string; extra: string | null } {
  switch (content.kind) {
    case "post":
      return { title: null, body: content.caption, extra: tags(content.hashtags) || null };
    case "clip": {
      // The whole script, so you can film from the card.
      const script = [
        content.shots.length > 0 && `Film:\n${content.shots.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
        content.onScreenText.length > 0 && `On screen:\n${content.onScreenText.map((t) => `• ${t}`).join("\n")}`,
        `Caption: ${content.caption}`,
      ];
      return { title: `Hook: ${content.hook}`, body: script.filter(Boolean).join("\n\n"), extra: tags(content.hashtags) || null };
    }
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
