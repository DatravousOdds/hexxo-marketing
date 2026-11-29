import { expect, test } from "vitest";
import { copyText } from "../src/components/preview";

test("Copy post gives the caption, hashtags and tracking link, ready to paste", () => {
  const text = copyText({
    kind: "post", caption: "New drops Friday", hashtags: ["#sneakers", "resale"], link: "https://hexxo.store/?utm_source=x",
  });
  expect(text).toBe("New drops Friday\n\n#sneakers #resale\n\nhttps://hexxo.store/?utm_source=x");
});

test("a post with no hashtags or link copies just the caption", () => {
  expect(copyText({ kind: "post", caption: "New drops Friday", hashtags: [] })).toBe("New drops Friday");
});
