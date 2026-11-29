import { expect, test } from "vitest";
import { TRANSITIONS, type Status } from "@hexxo/shared";
import { ownerActions } from "../src/components/actions";

const statuses = Object.keys(TRANSITIONS) as Status[];

// A move with no label is silently dropped, so a new owner move added to
// TRANSITIONS without one would leave you with no button for it.
test("every move you're allowed to make has a button", () => {
  for (const status of statuses) {
    const yours = TRANSITIONS[status].filter((t) => t.by === "owner").map((t) => t.to);
    expect(ownerActions(status).map((a) => a.to), status).toEqual(yours);
  }
});

test("moves the agent or the timer make never show up as buttons", () => {
  expect(ownerActions("revising")).toEqual([]); // the agent is redrafting
  expect(ownerActions("publishing")).toEqual([]); // the timer is sending it
});

test("Edit needs a note for the agent; a reject reason is optional", () => {
  const notes = Object.fromEntries(ownerActions("pending").map((a) => [a.label, a.needsNote]));
  expect(notes).toEqual({ Approve: null, Edit: "required", Reject: "optional" });
});
