import { deliveryOf, type QueueItem } from "@hexxo/shared";
import type { Notify } from "../notify.js";
import type { QueueStore } from "../store/queueStore.js";
import { publishItem } from "./publishItem.js";
import { LATE_GRACE_MS } from "./gate.js";
import { remindNeedsYou, remindToApprove } from "./reminders.js";
import type { Sender } from "./senders.js";

/** How often the timer runs. Keep it well under LATE_GRACE_MS, or posts miss their window. */
export const TICK_MS = 60_000;

/** A send takes seconds. A post on "sending" this long means the server died mid-send. */
export const STUCK_MS = 10 * 60_000;

const STUCK_NOTE =
  "The server stopped while sending this. If it's live, press Mark posted. If not, post it yourself or press Skip.";

const EXPIRED_NOTE = "Its posting time passed, so it can't go out.";

/** Runs one step for one post. A failure is logged and doesn't stop the other posts. */
async function safely<T>(id: string, step: () => Promise<T>): Promise<T | null> {
  try {
    return await step();
  } catch (e) {
    console.error(`Timer: post ${id} hit an error`, e);
    return null;
  }
}

/**
 * One run of the timer. First, stuck posts go back to you to check. Then
 * every approved post whose time has come goes out, one at a time, which
 * keeps us under each network's posting limits. You get one email about the
 * ones that are now yours or went wrong. Last, posts still waiting
 * on you after their window has closed are marked expired.
 *
 * `clock` is read again before each post: sends take time, and a post near
 * the end of a long run must be checked against the time it actually goes out.
 */
export async function tick(store: QueueStore, clock: () => Date, send: Sender, notify: Notify | null = null): Promise<void> {
  const now = clock();
  const ended: Array<QueueItem | null> = [];
  // updatedAt is when the post started sending: nothing else changes a post mid-send.
  const stuck = (await store.list({ status: "publishing" }))
    .filter((i) => now.getTime() - Date.parse(i.updatedAt) > STUCK_MS);
  for (const item of stuck) {
    ended.push(await safely(item.id, () => store.transition(item.id, "handed_off", "system", { note: STUCK_NOTE })));
  }

  for (const item of await store.list({ status: "approved", dueBy: now })) {
    ended.push(await safely(item.id, () =>
      deliveryOf(item.kind, item.channel) === "handoff"
        ? store.transition(item.id, "handed_off", "system") // the dashboard now says "post this now"
        : publishItem(store, item.id, clock(), send),
    ));
  }
  // Anything that didn't simply go out is now yours.
  if (notify) await remindNeedsYou(notify, ended.filter((i): i is QueueItem => i !== null && i.status !== "posted"));

  // Runs after sending, so a missed post sent back to you above expires in this same run.
  // The cutoff is 1ms past the gate's window: a post the gate could still send stays approvable.
  const cutoff = new Date(now.getTime() - LATE_GRACE_MS - 1);
  for (const status of ["pending", "revising"] as const) {
    for (const item of await store.list({ status, dueBy: cutoff })) {
      await safely(item.id, () => store.transition(item.id, "expired", "system", { note: EXPIRED_NOTE }));
    }
  }
}

/**
 * Starts the timer. The next run is booked only after this one ends, so slow
 * sends never stack runs on top of each other. `finally` books it even when a
 * run throws, so one bad minute can't stop the timer for good.
 */
export function startScheduler(store: QueueStore, send: Sender, notify: Notify | null = null): void {
  // shortcut: kept in memory, so a reminder due in the seconds the server is down is missed; save it in Supabase if that matters.
  let remindedTo = new Date();
  const run = async () => {
    try {
      await tick(store, () => new Date(), send, notify);
      const now = new Date();
      if (notify) await remindToApprove(store, notify, remindedTo, now);
      remindedTo = now; // only once it worked: if Supabase is down, the next run covers this one's reminders
    } catch (e) {
      console.error("Timer: run failed", e);
    } finally {
      setTimeout(run, TICK_MS);
    }
  };
  void run();
}
