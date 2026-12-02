import { z } from "zod";

// One content shape per kind. A discriminated union on `kind` means zod
// (and TypeScript) pick the right shape from that one field, so a "post"
// can't sneak through with an email's fields, or without a caption.

const nonEmpty = z.string().trim().min(1);

export const PostContentSchema = z.object({
  kind: z.literal("post"),
  caption: nonEmpty,
  hashtags: z.array(z.string().regex(/^#?\w+$/)).max(30).default([]),
  link: z.url().optional(), // carries UTM params so the scorecard can attribute buyers
});

export const ClipContentSchema = z.object({
  kind: z.literal("clip"),
  caption: nonEmpty,
  hashtags: z.array(z.string().regex(/^#?\w+$/)).max(30).default([]),
  hook: nonEmpty,                 // first line on screen / first words spoken
  shots: z.array(z.string()).default([]), // what to film, in order, when you film it yourself
  onScreenText: z.array(z.string()).default([]),
  aiGenerated: z.boolean().default(false), // TikTok asks for a label on realistic AI video
});

export const EmailContentSchema = z.object({
  kind: z.literal("email"),
  subject: nonEmpty.max(120),
  preheader: z.string().max(150).default(""),
  html: nonEmpty,
  text: nonEmpty,                 // plain-text part; improves deliverability
  segment: nonEmpty,              // Resend audience or segment name
});

export const OutreachContentSchema = z.object({
  kind: z.literal("outreach"),
  to: nonEmpty,                   // email address for gmail, @handle for DMs
  subject: z.string().max(120).optional(),
  body: nonEmpty,
});

export const RedditReplyContentSchema = z.object({
  kind: z.literal("reddit_reply"),
  subreddit: z.string().regex(/^r\/\w+$/),
  threadUrl: z.url().optional(),  // absent = a new post, then title is required
  title: z.string().max(300).optional(),
  body: nonEmpty,
}).refine((c) => c.threadUrl || c.title, { message: "A new Reddit post needs a title" });

export const PageContentSchema = z.object({
  kind: z.literal("page"),
  path: z.string().regex(/^\/[a-z0-9\-/]*$/), // e.g. /guides/sell-sneakers-fort-worth
  title: nonEmpty.max(70),
  metaDescription: nonEmpty.max(160),
  html: nonEmpty,
});

export const AdProposalContentSchema = z.object({
  kind: z.literal("ad_proposal"),
  sourceItemId: z.uuid(),          // the post that already performed
  budgetCents: z.int().positive(), // integer cents: no float rounding on money
  durationDays: z.int().min(1).max(30),
  expectedResult: nonEmpty,
});

export const ContentSchema = z.discriminatedUnion("kind", [
  PostContentSchema,
  ClipContentSchema,
  EmailContentSchema,
  OutreachContentSchema,
  RedditReplyContentSchema,
  PageContentSchema,
  AdProposalContentSchema,
]);
export type Content = z.infer<typeof ContentSchema>;
