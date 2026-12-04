import type { QueueItem } from "@hexxo/shared";
import { TransitionError, type QueueStore } from "../store/queueStore.js";
import { checkGate, type GateBlock } from "./gate.js";
import { PostByHand, SendRefused, type Sender } from "./senders.js";

/** A send with no answer by now goes to you to check. Video uploads may need longer: revisit with real senders. */
export const SEND_TIMEOUT_MS = 2 * 60_000;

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
  // The claim only succeeds if the version the gate checked is still the approved one.
  try {
    await store.transition(id, "publishing", "system", { ifApprovedFingerprint: item.approvedFingerprint });
  } catch (e) {
    if (e instanceof TransitionError) return null; // unapproved or re-approved while the gate was checking
    throw e;
  }

  let externalUrl: string;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new AbortController();
  try {
    // The time limit stops a network that never answers from freezing the
    // timer, and tells the sender to cancel its request.
    ({ externalUrl } = await Promise.race([
      send(item, stop.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          stop.abort();
          reject(new Error(`No answer from ${item.channel} in time`));
        }, SEND_TIMEOUT_MS);
      }),
    ]));
  } catch (e) {
    if (e instanceof SendRefused) return store.transition(id, "failed", "system", { note: errorText(e) });
    if (e instanceof PostByHand) return store.transition(id, "handed_off", "system", { note: errorText(e) });
    // Not sure it went out (a timeout, a dropped connection). "Failed" would
    // offer Retry and could post it twice, so it goes to you to check.
    return store.transition(id, "handed_off", "system", {
      // A late request can still land, so you wait before posting by hand.
      note: `Not sure this went out (${errorText(e)}). Wait a few minutes, then check. If it's live, press Mark posted. If not, post it yourself or press Skip.`,
    });
  } finally {
    clearTimeout(timer);
  }
  // Outside the try on purpose: if saving "posted" fails, the post stays on
  // "sending". Marking it "failed" would invite a retry of a post that went out.
  return store.transition(id, "posted", "system", { externalUrl });
}
