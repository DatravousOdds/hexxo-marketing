import { CHANNEL_DELIVERY } from "@hexxo/shared";
import type { QueueStore } from "../store/queueStore.js";
import { publishItem } from "./publishItem.js";
import type { Sender } from "./senders.js";

/** How often the timer runs. Keep it well under LATE_GRACE_MS, or posts miss their window. */
export const TICK_MS = 60_000;

/** A send takes seconds. A post on "sending" this long means the server died mid-send. */
export const STUCK_MS = 10 * 60_000;

const STUCK_NOTE =
  "The server stopped while sending this. If it's live, press Mark posted. If not, post it yourself or press Skip.";

/** Runs one step for one post. A failure is logged and doesn't stop the other posts. */
async function safely(id: string, step: () => Promise<unknown>): Promise<void> {
  try {
    await step();
  } catch (e) {
    console.error(`Timer: post ${id} hit an error`, e);
  }
}

/**
 * One run of the timer. First, stuck posts go back to you to check. Then
 * every approved post whose time has come goes out, one at a time, which
 * keeps us under each network's posting limits.
 */
export async function tick(store: QueueStore, now: Date, send: Sender): Promise<void> {
  // updatedAt is when the post started sending: nothing else changes a post mid-send.
  const stuck = (await store.list({ status: "publishing" }))
    .filter((i) => now.getTime() - Date.parse(i.updatedAt) > STUCK_MS);
  for (const item of stuck) {
    await safely(item.id, () => store.transition(item.id, "handed_off", "system", { note: STUCK_NOTE }));
  }

  for (const item of await store.list({ status: "approved", dueBy: now })) {
    await safely(item.id, () =>
      CHANNEL_DELIVERY[item.channel] === "handoff"
        ? store.transition(item.id, "handed_off", "system") // the dashboard now says "post this now"
        : publishItem(store, item.id, now, send),
    );
  }
}

/**
 * Starts the timer. The next run is booked only after this one ends, so slow
 * sends never stack runs on top of each other. `finally` books it even when a
 * run throws, so one bad minute can't stop the timer for good.
 */
export function startScheduler(store: QueueStore, send: Sender): void {
  const run = async () => {
    try {
      await tick(store, new Date(), send);
    } catch (e) {
      console.error("Timer: run failed", e);
    } finally {
      setTimeout(run, TICK_MS);
    }
  };
  void run();
}
