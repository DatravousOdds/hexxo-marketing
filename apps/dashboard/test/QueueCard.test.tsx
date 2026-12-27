import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QueueItem } from "@hexxo/shared";
import App from "../src/App";
import { QueueCard } from "../src/components/QueueCard";

afterEach(cleanup);

const post = (changes: Partial<QueueItem> = {}): QueueItem => ({
  id: "6f1c7f2e-0c1a-4d4e-9a39-2b8f4d3c1a10", weekOf: "2026-11-29", agent: "social", kind: "post", channel: "x",
  status: "pending", scheduledFor: "2026-11-30T12:00:00-06:00",
  content: { kind: "post", caption: "New drops Friday", hashtags: ["#sneakers"], link: "https://hexxo.store/?utm_source=x" },
  media: [], fingerprint: "f", approvedFingerprint: null, approvedAt: null, revision: 1, editNote: null,
  rejectReason: null, externalUrl: null, postedAt: null, lastError: null,
  createdAt: "2026-11-29T06:00:00Z", updatedAt: "2026-11-29T06:00:00Z",
  ...changes,
});
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("Approve sends the move straight away", async () => {
  const onMove = vi.fn(async () => {});
  render(<QueueCard item={post()} onMove={onMove} />);
  fireEvent.click(button("Approve"));
  await waitFor(() => expect(onMove).toHaveBeenCalledWith(post().id, "approved", undefined));
});

test("Edit asks what should change first, then sends your note", async () => {
  const onMove = vi.fn(async () => {});
  render(<QueueCard item={post()} onMove={onMove} />);
  fireEvent.click(button("Edit"));
  const note = screen.getByLabelText("What should change?") as HTMLTextAreaElement;
  expect(note.required).toBe(true);
  expect(onMove).not.toHaveBeenCalled();

  fireEvent.change(note, { target: { value: "Shorter, please" } });
  fireEvent.click(button("Edit"));
  await waitFor(() => expect(onMove).toHaveBeenCalledWith(post().id, "revising", "Shorter, please"));
});

test("if saving fails, the card says why and the buttons work again", async () => {
  const onMove = vi.fn(async () => {
    throw new Error("It changed while this was being saved. Refresh and try again.");
  });
  render(<QueueCard item={post()} onMove={onMove} />);
  fireEvent.click(button("Approve"));
  expect((await screen.findByRole("alert")).textContent).toContain("Refresh and try again");
  expect(button("Approve").disabled).toBe(false);
});

test("a hand-off post says it's your turn and copies the whole post", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<QueueCard item={post({ status: "handed_off" })} onMove={vi.fn()} />);
  expect(screen.getByText(/Your turn/)).toBeTruthy();

  fireEvent.click(button("Copy post"));
  await screen.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith("New drops Friday\n\n#sneakers\n\nhttps://hexxo.store/?utm_source=x");
  expect(button("Mark posted")).toBeTruthy();
  vi.unstubAllGlobals();
});

test("a newsletter handed to you copies as an email", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const email = post({
    agent: "email", kind: "email", channel: "email", status: "handed_off",
    content: { kind: "email", subject: "This week's drops", preheader: "", html: "<p>Hi</p>", text: "Hi", segment: "Newsletter" },
  });
  render(<QueueCard item={email} onMove={vi.fn()} />);
  fireEvent.click(button("Copy email"));
  await screen.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith("Subject: This week's drops\n\nHi");
  vi.unstubAllGlobals();
});

test("a video handed to you shows what to film and copies just the caption", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const video = post({
    agent: "video", kind: "clip", channel: "tiktok", status: "handed_off",
    content: { kind: "clip", hook: "Is your pair real?", caption: "How QuickCheck works", hashtags: [], shots: ["Close-up of the tag"], onScreenText: [], aiGenerated: false },
  });
  render(<QueueCard item={video} onMove={vi.fn()} />);
  expect(screen.getByText(/1\. Close-up of the tag/)).toBeTruthy();
  fireEvent.click(button("Copy caption"));
  await screen.findByText("Copied");
  expect(writeText).toHaveBeenCalledWith("How QuickCheck works");
  vi.unstubAllGlobals();
});

test("a posted item has no buttons", () => {
  render(<QueueCard item={post({ status: "posted" })} onMove={vi.fn()} />);
  expect(screen.queryAllByRole("button")).toEqual([]);
});

test("a post that went out by itself links to the live post", () => {
  render(<QueueCard item={post({ channel: "threads", status: "posted", externalUrl: "https://www.threads.com/@hexxo/post/abc" })} onMove={vi.fn()} />);
  expect(screen.getByRole("link", { name: "View post" }).getAttribute("href")).toBe("https://www.threads.com/@hexxo/post/abc");
});

test("a failed post waits for you in To review, not just under All", async () => {
  const failed = post({ channel: "threads", status: "failed", lastError: "Threads is down" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("status") ? [] : [failed])));
  render(<App />);
  expect(await screen.findByText("Couldn't post: Threads is down")).toBeTruthy();
  expect(button("Retry")).toBeTruthy();
  vi.unstubAllGlobals();
});

test("a post being redone stays in To review, and the new version shows up by itself", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let current = post({ status: "revising", editNote: "Make it shorter" });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(String(url).includes("status") ? [] : [current])));
  render(<App />);
  expect(await screen.findByText(/Your note: “Make it shorter”/)).toBeTruthy();

  current = post({ content: { kind: "post", caption: "New drops", hashtags: [] }, revision: 2 });
  await vi.advanceTimersByTimeAsync(10_000);
  // The card's text as a whole: the new version arrives in separate words.
  await waitFor(() => expect(screen.getByRole("article").textContent).toContain("New drops"));
  expect(button("Approve")).toBeTruthy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("an Instagram post shows its picture, with your sign-in sent, and a download; an X post shows none", async () => {
  const fetch = vi.fn(async (_url: string) => new Response(new Blob(["jpeg"], { type: "image/jpeg" })));
  vi.stubGlobal("fetch", fetch);
  // The test browser has no createObjectURL, so stand one in.
  vi.stubGlobal("URL", class extends URL { static createObjectURL = () => "blob:picture"; static revokeObjectURL = () => {}; });
  const picture = { layout: "statement" as const, theme: "red" as const, headline: "0% fees in 2027", points: [] };
  render(<QueueCard item={post({ channel: "instagram", content: { kind: "post", caption: "c", hashtags: [], picture } })} onMove={async () => {}} />);

  const img = (await screen.findByRole("img")) as HTMLImageElement;
  expect(img.src).toBe("blob:picture");
  expect(img.alt).toBe("0% fees in 2027");
  expect(String(fetch.mock.calls[0]?.[0])).toBe(`/api/queue/${post().id}/picture`);
  const download = screen.getByRole("link", { name: "Download picture" }) as HTMLAnchorElement;
  expect(download.getAttribute("download")).toBe("instagram-2026-11-30.jpg");

  cleanup();
  render(<QueueCard item={post()} onMove={async () => {}} />);
  expect(screen.queryByRole("img")).toBeNull();
  vi.unstubAllGlobals();
});

// happy-dom doesn't lay out text, so these say how tall the text is and stand in for the browser reporting its size.
function textHeight(full: number) {
  vi.stubGlobal("ResizeObserver", class {
    cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { this.cb(); }
    disconnect() {}
  });
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(full);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(Math.min(full, 240));
}

test("a long message shows 12 lines, and View all opens the rest", () => {
  textHeight(900);
  render(<QueueCard item={post()} onMove={vi.fn()} />);
  const body = screen.getByText(/New drops Friday/);
  expect(body.className).toContain("max-h-60");
  expect(button("View all").getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(button("View all"));
  expect(body.className).not.toContain("max-h-60");
  expect(button("Show less").getAttribute("aria-expanded")).toBe("true");

  fireEvent.click(button("Show less"));
  expect(body.className).toContain("max-h-60");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a short message has no View all button", () => {
  textHeight(40);
  render(<QueueCard item={post()} onMove={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "View all" })).toBeNull();

  // Exactly 12 lines at 14.5px text and 90% zoom measured 218px in a 217px box in Chrome: rounding, not more text.
  cleanup();
  textHeight(241);
  render(<QueueCard item={post()} onMove={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "View all" })).toBeNull();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("while the writer redoes a post, the card says so and shows your note", () => {
  render(<QueueCard item={post({ status: "revising", editNote: "Shorter, please" })} onMove={async () => {}} />);
  expect(screen.getByRole("status").textContent).toBe("Rewriting from your note…Your note: “Shorter, please”");
  expect(screen.getByRole("article").className).toContain("thinking-card");
});

test("a new version is revealed word by word, whole and with its line breaks", () => {
  const caption = `Fresh pairs\n\n${"word ".repeat(40)}end`;
  const { container, rerender } = render(<QueueCard item={post({ status: "revising", editNote: "x" })} onMove={async () => {}} />);
  rerender(<QueueCard item={post({ revision: 2, content: { kind: "post", caption, hashtags: [] } })} onMove={async () => {}} />);
  const words = container.querySelectorAll(".reveal-word");
  expect(words).toHaveLength(31); // 30 words, then the rest together
  expect([...words].map((w) => w.textContent).join("")).toBe(caption);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("a failed rewrite comes back as the same version, so nothing is revealed", () => {
  const { container, rerender } = render(<QueueCard item={post({ status: "revising", editNote: "x" })} onMove={async () => {}} />);
  rerender(<QueueCard item={post({ lastError: "Couldn't rewrite it" })} onMove={async () => {}} />);
  expect(container.querySelector(".reveal-word")).toBeNull();
  expect(screen.getByRole("article").className).not.toContain("thinking-card");
});
