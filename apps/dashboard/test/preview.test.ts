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

const newsletter = {
  kind: "email" as const, subject: "This week's drops", preheader: "Three pairs under $100",
  html: "<p>Hi there</p>", text: "Hi there", segment: "Newsletter",
};

test("Copy email labels the subject and preview text, then the email itself", () => {
  expect(copyText(newsletter)).toBe("Subject: This week's drops\nPreview text: Three pairs under $100\n\nHi there");
});

test("an email with no preview text leaves that line out", () => {
  expect(copyText({ ...newsletter, preheader: "" })).toBe("Subject: This week's drops\n\nHi there");
});
