import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { HEIGHT, LAYOUTS, THEMES, WIDTH, headlineSize, makePicture } from "../src/picture.js";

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
