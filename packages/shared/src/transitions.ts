import type { Actor, Status } from "./enums.js";

/**
 * Every allowed status move, and who may make it.
 * The dashboard uses this to decide which buttons to show; the server checks
 * it before every update; the Postgres trigger (next step) enforces the same
 * table so a server bug still can't make an illegal move.
 */
export const TRANSITIONS: Record<Status, ReadonlyArray<{ to: Status; by: Actor }>> = {
  pending: [
    { to: "approved", by: "owner" },
    { to: "revising", by: "owner" },  // Edit: your note goes back to the agent
    { to: "rejected", by: "owner" },
    { to: "expired", by: "system" },  // slot passed with no answer
  ],
  revising: [
    { to: "pending", by: "agent" },   // redraft is back, revision + 1
    { to: "expired", by: "system" },
  ],
  approved: [
    { to: "publishing", by: "system" }, // auto channels, at the slot, gate passed
    { to: "handed_off", by: "system" }, // hand-off channels, at the slot
    { to: "pending", by: "owner" },     // unapprove
    { to: "pending", by: "system" },    // content changed after approval
  ],
  publishing: [
    { to: "posted", by: "system" },
    { to: "failed", by: "system" },
    { to: "handed_off", by: "system" }, // stuck: you check whether it went out. Not "failed", whose Retry could post twice.
  ],
  failed: [
    { to: "approved", by: "owner" },  // retry the same, already-approved version
    { to: "pending", by: "owner" },   // send it back for changes
  ],
  handed_off: [
    { to: "posted", by: "owner" },    // you mark it done
    { to: "expired", by: "owner" },   // you decided not to post it
  ],
  posted: [],
  rejected: [],
  expired: [],
};

export function canTransition(from: Status, to: Status, by: Actor): boolean {
  return TRANSITIONS[from].some((t) => t.to === to && t.by === by);
}

export function isTerminal(status: Status): boolean {
  return TRANSITIONS[status].length === 0;
}
