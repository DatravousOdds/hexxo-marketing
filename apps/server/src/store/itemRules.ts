import { randomUUID } from "node:crypto";
import {
  DraftInputSchema, canTransition, fingerprintOf,
  type Actor, type Content, type QueueItem, type Status,
} from "@hexxo/shared";
import { TransitionError, type TransitionDetails } from "./queueStore.js";

// What a new item looks like and what each move changes, in one place. Both
// stores call these, so memory (tests) and Supabase (real use) can't drift.

/** Validates an agent's draft and builds the pending item. Saves nothing. */
export async function newItem(input: unknown): Promise<QueueItem> {
  const draft = DraftInputSchema.parse(input);
  const now = new Date().toISOString();
  const media = draft.media.map((m) => ({ ...m, id: randomUUID() }));
  return {
    id: randomUUID(),
    weekOf: draft.weekOf,
    agent: draft.agent,
    kind: draft.content.kind,
    channel: draft.channel,
    status: "pending",
    scheduledFor: draft.scheduledFor,
    content: draft.content,
    media,
    fingerprint: await fingerprintOf({ ...draft, kind: draft.content.kind, media }),
    approvedFingerprint: null,
    approvedAt: null,
    revision: 1,
    editNote: null,
    rejectReason: null,
    externalUrl: null,
    postedAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** An agent's new version of an item, put through the same checks as a new draft. */
export async function redraftOf(item: QueueItem, content: Content): Promise<NonNullable<TransitionDetails["redraft"]>> {
  const checked = await newItem({ ...item, content });
  return { content: checked.content, fingerprint: checked.fingerprint };
}

/** The item after a move, or a TransitionError if the move isn't allowed. Saves nothing. */
export function applyTransition(
  item: QueueItem, to: Status, by: Actor, details: TransitionDetails, now: string,
): QueueItem {
  const from = item.status;
  if (!canTransition(from, to, by)) {
    throw new TransitionError("not_allowed", `${by} can't move an item from ${from} to ${to}`);
  }
  if (details.ifApprovedFingerprint !== undefined && item.approvedFingerprint !== details.ifApprovedFingerprint) {
    throw new TransitionError("not_allowed", "The approved version changed while it was being checked");
  }
  const note = details.note?.trim() || null;
  if (to === "revising" && !note) {
    throw new TransitionError("note_required", "Say what to change so the agent can redraft");
  }

  const next: QueueItem = { ...item, status: to, updatedAt: now };

  // Side effects of specific moves. Approval locks the exact version you saw.
  if (to === "approved") {
    next.approvedFingerprint = item.fingerprint;
    next.approvedAt = now;
  }
  if (from === "approved" && to === "pending") {
    next.approvedFingerprint = null;
    next.approvedAt = null;
  }
  if (to === "revising") next.editNote = note;
  if (from === "revising" && to === "pending" && details.redraft) {
    Object.assign(next, details.redraft);
    next.revision = item.revision + 1;
  }
  if (to === "rejected") next.rejectReason = note;
  if (to === "posted") {
    next.postedAt = now;
    next.externalUrl = details.externalUrl ?? null;
  }
  // A note from the system or an agent is a problem report, and it belongs to the move
  // that made it. Any other move clears it, so an old "missed its time"
  // never shows on a fresh redraft.
  next.lastError = by === "owner" ? null : note;
  return next;
}
