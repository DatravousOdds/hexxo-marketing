import { z } from "zod";
import {
  AgentSchema, ChannelSchema, KindSchema, StatusSchema,
  CAPTION_LIMITS, KIND_CHANNELS, deliveryOf,
} from "./enums.js";
import { ContentSchema } from "./content.js";

export const MediaSchema = z.object({
  id: z.uuid(),
  position: z.int().min(0),
  kind: z.enum(["image", "video"]),
  storagePath: z.string().min(1),           // path in Supabase Storage
  sha256: z.string().regex(/^[a-f0-9]{64}$/), // part of the fingerprint
  altText: z.string().max(1000).default(""),
});
export type Media = z.infer<typeof MediaSchema>;

/**
 * What an agent hands in. Everything the server sets itself
 * (id, status, fingerprint, timestamps) is absent on purpose:
 * an agent can't create an item that's already "approved".
 */
export const DraftInputSchema = z
  .object({
    weekOf: z.iso.date(),           // the Sunday of the approval batch
    agent: AgentSchema,
    channel: ChannelSchema,
    scheduledFor: z.iso.datetime({ offset: true }),
    content: ContentSchema,
    media: z.array(MediaSchema.omit({ id: true })).max(10).default([]),
  })
  .superRefine((d, ctx) => {
    const kind = d.content.kind;
    if (!KIND_CHANNELS[kind].includes(d.channel)) {
      ctx.addIssue({ code: "custom", path: ["channel"], message: `${kind} can't go to ${d.channel}` });
    }
    const limit = CAPTION_LIMITS[d.channel];
    if (limit && "caption" in d.content && d.content.caption.length > limit) {
      ctx.addIssue({ code: "custom", path: ["content", "caption"], message: `Over ${d.channel}'s ${limit}-character limit` });
    }
    // A clip you post yourself can be just the script: you film it. One posted for you needs the video.
    if (kind === "clip" && deliveryOf(kind, d.channel) === "auto" && !d.media.some((m) => m.kind === "video")) {
      ctx.addIssue({ code: "custom", path: ["media"], message: "A clip needs a video" });
    }
    // Instagram won't take a post without a picture: one the server draws, or an image.
    if (d.content.kind === "post" && d.channel === "instagram" && !d.content.picture && !d.media.some((m) => m.kind === "image")) {
      ctx.addIssue({ code: "custom", path: ["content", "picture"], message: "An Instagram post needs a picture" });
    }
  });
export type DraftInput = z.infer<typeof DraftInputSchema>;

/**
 * A full row as the server and dashboard see it (camelCase).
 * The database uses snake_case; the server maps between them in one place.
 */
export const QueueItemSchema = z.object({
  id: z.uuid(),
  weekOf: z.iso.date(),
  agent: AgentSchema,
  kind: KindSchema,
  channel: ChannelSchema,
  status: StatusSchema,
  scheduledFor: z.iso.datetime({ offset: true }),
  content: ContentSchema,
  media: z.array(MediaSchema),
  fingerprint: z.string(),
  approvedFingerprint: z.string().nullable(),
  approvedAt: z.iso.datetime({ offset: true }).nullable(),
  revision: z.int().min(1),
  editNote: z.string().nullable(),
  rejectReason: z.string().nullable(),
  externalUrl: z.url().nullable(),
  postedAt: z.iso.datetime({ offset: true }).nullable(),
  lastError: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;
