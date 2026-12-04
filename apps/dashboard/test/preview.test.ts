import { expect, test } from "vitest";
import { copyText, preview } from "../src/components/preview";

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

const script = {
  kind: "clip" as const, hook: "Is your pair real?", caption: "How QuickCheck works", hashtags: ["#legitcheck"],
  shots: ["Close-up of the tag", "Stitching under good light"], onScreenText: ["Step 1: tag", "Step 2: stitching"], aiGenerated: false,
};

test("a video card shows the whole script: the hook, what to film, the on-screen text and the caption", () => {
  expect(preview(script)).toEqual({
    title: "Hook: Is your pair real?",
    body: "Film:\n1. Close-up of the tag\n2. Stitching under good light\n\nOn screen:\n• Step 1: tag\n• Step 2: stitching\n\nCaption: How QuickCheck works",
    extra: "#legitcheck",
  });
});

test("Copy caption gives just what you paste when you post the video", () => {
  expect(copyText(script)).toBe("How QuickCheck works\n\n#legitcheck");
});

const guide = {
  kind: "page" as const, path: "/guides/sell-sneakers", title: "Where to sell sneakers", metaDescription: "Your options, compared.",
  html: "<p>Three options &#38; tips.</p>\n<h2>Sell online</h2>\n<p>Take clear photos.</p>\n<ul><li>Heel</li><li>Size tag</li></ul>",
};

test("a guide's card shows every word of the page, its address and what Google shows", () => {
  expect(preview(guide)).toEqual({
    title: "Where to sell sneakers",
    body: "Three options & tips.\n\nSELL ONLINE\n\nTake clear photos.\n\n• Heel\n• Size tag",
    extra: "Address: /guides/sell-sneakers · Google shows: Your options, compared.",
  });
});

test("Copy page gives the page itself, not its description", () => {
  expect(copyText(guide)).toBe(guide.html);
});
