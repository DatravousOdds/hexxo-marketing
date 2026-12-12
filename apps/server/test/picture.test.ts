import { test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import assert from "node:assert/strict";
import sharp from "sharp";
import { LAYOUTS, THEMES } from "@hexxo/shared";
import { HEIGHT, WIDTH, headlineSize, makePicture } from "../src/picture.js";
import { queueRouter } from "../src/routes/queue.js";
import { MemoryQueueStore } from "../src/store/memoryStore.js";

test("every layout and theme makes an Instagram-ready JPEG", async () => {
  for (const layout of LAYOUTS) {
    for (const theme of THEMES) {
      const jpg = await makePicture({ layout, theme, label: "Seller tip", headline: "Photos that sell faster", subline: "Three quick fixes.", points: ["Shoot in daylight"] });
      const { format, width, height } = await sharp(jpg).metadata();
      assert.deepEqual({ format, width, height }, { format: "jpeg", width: WIDTH, height: HEIGHT }, `${layout}/${theme}`);
    }
  }
});

test("words the picture can't show are refused before anything is drawn", async () => {
  const base = { layout: "statement", theme: "red" } as const;
  await assert.rejects(makePicture({ ...base, headline: "New drops 🔥" }), /No emoji/);
  await assert.rejects(makePicture({ ...base, headline: "x".repeat(61) }));
  await assert.rejects(makePicture({ ...base, layout: "tip", headline: "Seller tip" }), /at least one point/);
});

test("a short headline gets the biggest size; a long word shrinks it so the word fits on one line", () => {
  assert.equal(headlineSize("New drops", 136), 136);
  const size = headlineSize("AUTHENTICATION", 136);
  assert.ok(size < 136 && size * 14 * 0.9 <= WIDTH - 2 * 96, `got ${size}`);
});

test("the dashboard gets a post's picture from its words, and a clear 'no picture' otherwise", async (t) => {
  const store = new MemoryQueueStore();
  const draft = { weekOf: "2026-11-29", agent: "social", scheduledFor: "2026-12-01T12:00:00-06:00" } as const;
  const instagram = await store.addDraft({ ...draft, channel: "instagram", content: { kind: "post", caption: "c", picture: { layout: "centered", theme: "black", headline: "New drops every week" } } });
  const x = await store.addDraft({ ...draft, channel: "x", content: { kind: "post", caption: "c" } });
  const server = express().use("/queue", queueRouter(store)).listen(0);
  t.after(() => server.close());
  const get = (id: string) => fetch(`http://localhost:${(server.address() as AddressInfo).port}/queue/${id}/picture`);

  const res = await get(instagram.id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).height, HEIGHT);
  assert.equal((await get(x.id)).status, 404);
  assert.equal((await get(crypto.randomUUID())).status, 404);
});
