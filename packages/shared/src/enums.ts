import { z } from "zod";

// Each list is declared once as a const array. The zod enum (runtime check)
// and the TypeScript type (compile-time check) are both derived from it,
// so they can never disagree. The Postgres enums in the migration copy these.

export const AGENTS = ["lead", "social", "video", "email", "seo_geo", "community", "ads"] as const;
export const AgentSchema = z.enum(AGENTS);
export type Agent = z.infer<typeof AgentSchema>;

export const KINDS = ["post", "clip", "email", "outreach", "reddit_reply", "page", "ad_proposal"] as const;
export const KindSchema = z.enum(KINDS);
export type Kind = z.infer<typeof KindSchema>;

export const CHANNELS = [
  "instagram", "tiktok", "linkedin", "x", "threads", "reddit", "email", "gmail", "site",
] as const;
export const ChannelSchema = z.enum(CHANNELS);
export type Channel = z.infer<typeof ChannelSchema>;

export const STATUSES = [
  "pending", "revising", "approved", "publishing", "posted",
  "failed", "handed_off", "rejected", "expired",
] as const;
export const StatusSchema = z.enum(STATUSES);
export type Status = z.infer<typeof StatusSchema>;

export const ACTORS = ["owner", "agent", "system"] as const;
export type Actor = (typeof ACTORS)[number];

/**
 * How each channel goes out (plan, "How each channel posts").
 * "auto": a publisher sends it at its slot, after the gate passes.
 * "handoff": the dashboard gives you the content and you post it yourself.
 * Kept here, not stored per item, because it's a fact about the channel.
 */
const CHANNEL_DELIVERY: Record<Channel, "auto" | "handoff"> = {
  instagram: "auto",
  linkedin: "auto",
  x: "handoff",       // for now: X charges per API post (about 20¢ with a link)
  threads: "auto",    // with your connected account; until it can, the server hands posts to you
  email: "auto",      // through Resend once it has a key and a from address; until then the server hands emails to you
  gmail: "auto",
  tiktok: "handoff", // API posts stay private until TikTok's app audit passes
  reddit: "handoff", // always posted by you, inside each subreddit's rules
  site: "auto",      // guides: approved ones go live on the store, which reads them from /api/guides
};

/**
 * How one item goes out. Most follow their channel, but a DM is never
 * auto-sent as a public post, and nothing that spends money is automatic.
 */
export function deliveryOf(kind: Kind, channel: Channel): "auto" | "handoff" {
  if (kind === "ad_proposal") return "handoff";                  // you set up the spend yourself
  if (kind === "outreach" && channel !== "gmail") return "handoff"; // DMs: you send them
  return CHANNEL_DELIVERY[channel];
}

/** Which channels each kind may target. Checked when a draft is created. */
export const KIND_CHANNELS: Record<Kind, readonly Channel[]> = {
  post: ["instagram", "tiktok", "linkedin", "x", "threads"],
  clip: ["instagram", "tiktok"],
  email: ["email"],
  outreach: ["gmail", "instagram", "tiktok", "x", "linkedin"], // non-gmail = DM hand-off
  reddit_reply: ["reddit"],
  page: ["site"],
  ad_proposal: ["instagram", "tiktok"],
};

/**
 * Caption limits per channel, in characters.
 * VERIFY against each network's current docs before launch; networks change these.
 */
export const CAPTION_LIMITS: Partial<Record<Channel, number>> = {
  x: 280,
  threads: 500,
  instagram: 2200,
  tiktok: 2200,
  linkedin: 3000,
};
