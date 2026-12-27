import type { Actor, Content, Kind, QueueItem, Status } from "@hexxo/shared";

export type AuditEntry = {
  itemId: string;
  action: string;
  fromStatus: Status;
  toStatus: Status;
  fingerprint: string;
  actor: Actor;
  at: string;
  note: string | null;
};

/** Something true about the business. `lastDay` (YYYY-MM-DD) is the last day it's true; null means it has no end. */
export type Fact = { fact: string; lastDay: string | null };

/** Why a transition was refused. Routes turn these into HTTP status codes. */
export class TransitionError extends Error {
  constructor(public readonly code: "not_found" | "not_allowed" | "note_required", message: string) {
    super(message);
  }
}

/**
 * Extra facts saved with a move. `note` is the edit note, reject reason or
 * error message, depending on the move. `externalUrl` is the live post's link.
 * `ifApprovedFingerprint` refuses the move unless that version is still the
 * approved one, so the sender only claims the exact version it checked.
 * `redraft` is the agent's new version, coming back for your approval.
 */
export type TransitionDetails = {
  note?: string; externalUrl?: string; ifApprovedFingerprint?: string | null;
  redraft?: { content: Content; fingerprint: string };
};

/**
 * Where queue items live. Routes only talk to this interface, so swapping the
 * in-memory version for a Supabase one later changes no route or page code.
 * Methods are async even in memory because the database version will be.
 */
export interface QueueStore {
  /** Validates an agent's draft and saves it as pending. */
  addDraft(input: unknown): Promise<QueueItem>;
  /** `dueBy` keeps only items whose slot is at or before that moment. */
  list(filter?: { weekOf?: string; status?: Status; kind?: Kind; dueBy?: Date }): Promise<QueueItem[]>;
  get(id: string): Promise<QueueItem | null>;
  /** Moves an item to a new status if TRANSITIONS allows it for this actor. */
  transition(id: string, to: Status, by: Actor, details?: TransitionDetails): Promise<QueueItem>;
  audit(itemId: string): Promise<AuditEntry[]>;
  /** Everything on file about the business, ended promotions included. Writers go through briefFor, which drops those. */
  facts(): Promise<Fact[]>;
}
