import { TRANSITIONS, type Status } from "@hexxo/shared";

export type Action = { to: Status; label: string; needsNote: "required" | "optional" | null; tone: "primary" | "neutral" | "danger" };

// Labels for the owner's moves. Which buttons appear comes from TRANSITIONS,
// so the page can never offer a move the server would refuse.
const LABELS: Partial<Record<`${Status}->${Status}`, Omit<Action, "to">>> = {
  "pending->approved": { label: "Approve", needsNote: null, tone: "primary" },
  "pending->revising": { label: "Edit", needsNote: "required", tone: "neutral" },
  "pending->rejected": { label: "Reject", needsNote: "optional", tone: "danger" },
  "approved->pending": { label: "Unapprove", needsNote: null, tone: "neutral" },
  "failed->approved": { label: "Retry", needsNote: null, tone: "primary" },
  "failed->pending": { label: "Send back", needsNote: null, tone: "neutral" },
  "handed_off->posted": { label: "Mark posted", needsNote: null, tone: "primary" },
  "handed_off->expired": { label: "Skip", needsNote: null, tone: "neutral" },
};

export function ownerActions(status: Status): Action[] {
  return TRANSITIONS[status]
    .filter((t) => t.by === "owner")
    .flatMap((t) => {
      const meta = LABELS[`${status}->${t.to}`];
      return meta ? [{ to: t.to, ...meta }] : [];
    });
}
