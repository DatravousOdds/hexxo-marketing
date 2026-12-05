import type { Channel, QueueItem } from "@hexxo/shared";

/**
 * Sends one post to its network and returns the link. Cancel the request when
 * `signal` aborts: the time limit ran out and the post is now yours to check.
 * Throw PostByHand when it can't post this one for you, before sending anything.
 * Throw SendRefused only when the network clearly said no and nothing went
 * out. Any other error means "not sure", and the post goes to you to check.
 */
export type Sender = (item: QueueItem, signal: AbortSignal) => Promise<{ externalUrl: string }>;

/** The network refused the post, so it's safe to mark it failed and offer Retry. */
export class SendRefused extends Error {}

/** Nothing was sent, and Retry wouldn't help (like no connected account), so you post this one yourself. */
export class PostByHand extends Error {}

/** Pretends to post. Nothing leaves the server. */
export const sendFake: Sender = async (item) => ({
  externalUrl: `https://example.com/fake-post/${item.id}`,
});

/** Posts for real to each network in `byChannel`. Posts for any other network come to you, never pretend-posted. */
export function realSender(byChannel: Partial<Record<Channel, Sender>>): Sender {
  return async (item, signal) => {
    const send = byChannel[item.channel];
    if (!send) throw new PostByHand(`Automatic posting to ${item.channel} isn't on. Post this one yourself, then press Mark posted.`);
    return send(item, signal);
  };
}

/**
 * Real posting only when PUBLISH_LIVE is exactly "true". Unset, typo'd or "TRUE" all stay off.
 * Read when this file loads, so .env must be loaded by Node's --env-file flag, not from code.
 */
export const LIVE = process.env.PUBLISH_LIVE === "true";
