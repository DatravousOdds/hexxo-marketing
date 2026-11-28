import type { QueueItem } from "@hexxo/shared";
import { TransitionError, type QueueStore } from "../store/queueStore.js";
import { checkGate, type GateBlock } from "./gate.js";
import type { Sender } from "./senders.js";

/** Gate answers that hand the post back to you. Every other "no" just waits. */
const SEND_BACK: Partial<Record<GateBlock, string>> = {
  changed_since_approval: "Changed after you approved it. Review it again.",
  missed_slot: "Missed its posting time.",
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sends one post if the gate allows it, and records how it went.
 * Returns the item as it ends up, or null when there was nothing to do yet.
 */
export async function publishItem(
  store: QueueStore, id: string, now: Date, send: Sender,
): Promise<QueueItem | null> {
  const item = await store.get(id);
  if (!item) return null;

  let gate;
  try {
    gate = await checkGate(item, now);
  } catch (e) {
    // The gate couldn't read the post, for example a broken date. Never send it.
    return store.transition(id, "pending", "system", { note: `Couldn't check this post: ${errorText(e)}` });
  }
  if (!gate.ok) {
    const why = SEND_BACK[gate.reason];
    return why ? store.transition(id, "pending", "system", { note: why }) : null;
  }

  // Mark it "sending" before the network call. If the server dies mid-send,
  // the post stays on "sending" for you to check instead of going out twice.
  // shortcut: this only re-checks the status, not which version is approved. The Postgres store's claim should also match approved_fingerprint.
  try {
    await store.transition(id, "publishing", "system");
  } catch (e) {
    if (e instanceof TransitionError) return null; // you unapproved it while the gate was checking
    throw e;
  }

  let externalUrl: string;
  try {
    ({ externalUrl } = await send(item));
  } catch (e) {
    return store.transition(id, "failed", "system", { note: errorText(e) });
  }
  // Outside the try on purpose: if saving "posted" fails, the post stays on
  // "sending". Marking it "failed" would invite a retry of a post that went out.
  return store.transition(id, "posted", "system", { externalUrl });
}
