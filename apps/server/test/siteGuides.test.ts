import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { Content } from "@hexxo/shared";
import { MemoryQueueStore } from "../src/store/memoryStore.js";
import { publishItem } from "../src/publish/publishItem.js";
import { PostByHand, realSender } from "../src/publish/senders.js";
import { siteSender } from "../src/publish/site.js";
import { liveGuides } from "../src/routes/guides.js";

// You approve before the slot, whatever day the tests run.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-07T12:00:00Z") });

const SLOT = "2026-12-12T10:00:00-06:00";
const send = realSender({ site: siteSender("https://hexxo.store") });
const signal = new AbortController().signal;

const guide = (slug: string): Content => ({
  kind: "page", path: `/guides/${slug}`, title: `Title ${slug}`, metaDescription: `About ${slug}`, html: `<p>${slug}</p>`,
});

async function draft(store: MemoryQueueStore, content: Content, scheduledFor = SLOT) {
  return store.addDraft({ weekOf: "2026-12-06", agent: "seo_geo", channel: "site", scheduledFor, content });
}

test("an approved guide goes live at its time, with its address on the store", async () => {
  const store = new MemoryQueueStore();
  const { id } = await draft(store, guide("where-to-sell"));
  await store.transition(id, "approved", "owner");

  const done = await publishItem(store, id, new Date(SLOT), send);

  assert.equal(done?.status, "posted");
  assert.equal(done?.externalUrl, "https://hexxo.store/guides/where-to-sell");
});

test("anything but a guide comes to you instead of going on the site", async () => {
  const store = new MemoryQueueStore();
  const item = await store.addDraft({ weekOf: "2026-12-06", agent: "social", channel: "threads", scheduledFor: SLOT, content: { kind: "post", caption: "Hi" } });
  await assert.rejects(siteSender("https://hexxo.store")(item, signal), PostByHand);
});

test("the public list has live guides only, newest first, and only what the page shows", async () => {
  const store = new MemoryQueueStore();
  const live = async (slug: string, at: string) => {
    const { id } = await draft(store, guide(slug));
    await store.transition(id, "approved", "owner");
    mock.timers.setTime(Date.parse(at));
    await publishItem(store, id, new Date(SLOT), send);
  };
  await live("older", "2026-12-12T16:00:00Z");
  await live("newer", "2026-12-12T16:05:00Z");
  await draft(store, guide("not-approved"));                                     // still waiting for you
  const { id } = await draft(store, guide("approved-not-yet-live"));
  await store.transition(id, "approved", "owner");                                // its time hasn't come

  const guides = await liveGuides(store);

  assert.deepEqual(guides.map((g) => g.path), ["/guides/newer", "/guides/older"]);
  assert.deepEqual(Object.keys(guides[0]!).sort(), ["html", "metaDescription", "path", "postedAt", "title"]);
});
