import type { QueueItem } from "@hexxo/shared";

/**
 * Sends one post to its network and returns the link. Cancel the request when
 * `signal` aborts: the time limit ran out and the post is now yours to check.
 * Throw SendRefused only when the network clearly said no and nothing went
 * out. Any other error means "not sure", and the post goes to you to check.
 */
export type Sender = (item: QueueItem, signal: AbortSignal) => Promise<{ externalUrl: string }>;

/** The network refused the post, so it's safe to mark it failed and offer Retry. */
export class SendRefused extends Error {}

/** Pretends to post. Nothing leaves the server. */
export const sendFake: Sender = async (item) => ({
  externalUrl: `https://example.com/fake-post/${item.id}`,
});

/** Each network (Instagram, X, ...) gets its own real sender in a later step. */
export const sendReal: Sender = async (item) => {
  throw new SendRefused(`Real posting to ${item.channel} isn't built yet`);
};

/**
 * Real posting only when PUBLISH_LIVE is exactly "true". Unset, typo'd or "TRUE" all stay fake.
 * Read when this file loads, so .env must be loaded by Node's --env-file flag, not from code.
 */
export const LIVE = process.env.PUBLISH_LIVE === "true";
export const send: Sender = LIVE ? sendReal : sendFake;
