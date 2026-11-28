import type { Actor, QueueItem, Status } from "@hexxo/shared";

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

/** Why a transition was refused. Routes turn these into HTTP status codes. */
export class TransitionError extends Error {
  constructor(public readonly code: "not_found" | "not_allowed" | "note_required", message: string) {
    super(message);
  }
}

/**
 * Where queue items live. Routes only talk to this interface, so swapping the
 * in-memory version for a Supabase one later changes no route or page code.
 * Methods are async even in memory because the database version will be.
 */
export interface QueueStore {
  list(filter?: { weekOf?: string; status?: Status }): Promise<QueueItem[]>;
  get(id: string): Promise<QueueItem | null>;
  /** Moves an item to a new status if TRANSITIONS allows it for this actor. */
  transition(id: string, to: Status, by: Actor, note?: string): Promise<QueueItem>;
  audit(itemId: string): Promise<AuditEntry[]>;
}
