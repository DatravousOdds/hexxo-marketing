import { deliveryOf, fingerprintOf, type QueueItem } from "@hexxo/shared";

/** Why the gate said no. The sending step reacts differently to each reason. */
export type GateBlock =
  | "not_approved"           // You haven't approved it, so the sender skips it.
  | "changed_since_approval" // It differs from the version you approved, so it goes back to you.
  | "handoff_channel"        // You post to this channel yourself, so it never goes out automatically.
  | "too_early"              // Its slot hasn't come yet. The next tick tries again.
  | "missed_slot";           // It's past the grace window, so it waits for you.

export type GateResult = { ok: true } | { ok: false; reason: GateBlock };

/** How late a post may still go out on its own. A scheduler tick can fire a little after the slot. */
export const LATE_GRACE_MS = 15 * 60 * 1000;

/**
 * The one check every publisher goes through. It only reads the item. It
 * changes no status and makes no network calls. The caller passes in `now`,
 * so tests can set the clock.
 *
 * The timing checks run last, so a post that is both edited and late comes
 * back to you as "edited", the reason you can act on. The timer only checks
 * posts at their slot, so an edit is caught then, not when it happens.
 */
export async function checkGate(item: QueueItem, now: Date): Promise<GateResult> {
  if (item.status !== "approved") return { ok: false, reason: "not_approved" };

  // Re-hash the item as it would go out. A null approvedFingerprint never
  // equals a hash, so a missing approval blocks here too.
  if (item.approvedFingerprint !== (await fingerprintOf(item))) {
    return { ok: false, reason: "changed_since_approval" };
  }

  if (deliveryOf(item.kind, item.channel) !== "auto") return { ok: false, reason: "handoff_channel" };

  const slot = Date.parse(item.scheduledFor);
  if (now.getTime() < slot) return { ok: false, reason: "too_early" };
  // Lateness counts from your yes when that came after the slot, so pressing Retry hours later still posts.
  const due = Math.max(slot, Date.parse(item.approvedAt ?? item.scheduledFor));
  if (now.getTime() - due <= LATE_GRACE_MS) return { ok: true };
  return { ok: false, reason: "missed_slot" }; // Only a time inside the window passes. Every other case ends here.
}
