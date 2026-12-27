import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FounderStory } from "../src/components/FounderStory";

// Node's own localStorage refuses to work in tests and hides the stand-in page's, so use a plain one.
const saved = new Map<string, string>();
beforeEach(() => vi.stubGlobal("localStorage", {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
}));
afterEach(() => {
  cleanup();
  saved.clear();
  vi.unstubAllGlobals();
});

const box = () => screen.getByLabelText(/your story/i);

test("Copy gives you exactly what you wrote, and is off while the box is empty", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<FounderStory />);
  const copy = screen.getByRole("button", { name: "Copy for LinkedIn" });
  expect(copy).toHaveProperty("disabled", true);

  fireEvent.change(box(), { target: { value: "This week at Hexxo we shipped LinkedIn posting." } });
  fireEvent.click(copy);

  await screen.findByText(/^Copied\./);
  expect(writeText).toHaveBeenCalledWith("This week at Hexxo we shipped LinkedIn posting.");
  expect(screen.getByText(/ \/ 3,000/).textContent).toBe("47 / 3,000");
});

test("the story is still there after you leave the tab or reload", () => {
  render(<FounderStory />);
  fireEvent.change(box(), { target: { value: "Half-told story" } });
  cleanup(); // leaving the tab unmounts it, like a reload

  render(<FounderStory />);
  expect(box()).toHaveProperty("value", "Half-told story");
});

test("over LinkedIn's limit, the count turns amber and says so", () => {
  render(<FounderStory />);
  fireEvent.change(box(), { target: { value: "a".repeat(3001) } });
  const count = screen.getByText(/3,001 \/ 3,000/);
  expect(count.textContent).toBe("3,001 / 3,000 (LinkedIn won't take more)");
  expect(count.className).toContain("text-amber-300");
});

/** A stand-in for the browser's speech-to-text: the test says words, the way Chrome would report them. */
class FakeRecognizer {
  static last: FakeRecognizer | null = null;
  continuous = false;
  interimResults = false;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() { FakeRecognizer.last = this; }
  say(transcript: string, isFinal = true) {
    act(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] }));
  }
}

test("hold ⌘D to talk: what you say goes in the box, and letting go of ⌘ stops", () => {
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
  render(<FounderStory />);
  fireEvent.change(box(), { target: { value: "Week 12." } });

  const bookmarked = fireEvent.keyDown(window, { key: "d", metaKey: true });
  expect(bookmarked).toBe(false); // the browser's bookmark shortcut was stopped
  const mic = FakeRecognizer.last!;
  expect(mic.start).toHaveBeenCalledOnce();
  fireEvent.keyDown(window, { key: "d", metaKey: true, repeat: true }); // holding repeats the press
  expect(mic.start).toHaveBeenCalledOnce();

  mic.say("we shipped the", false);
  expect(screen.getByRole("status").textContent).toBe("“we shipped the”");
  mic.say("we shipped the founder story tab");
  fireEvent.keyUp(window, { key: "Meta" });

  expect(mic.stop).toHaveBeenCalled();
  expect(box()).toHaveProperty("value", "Week 12. we shipped the founder story tab");
  expect(screen.getByRole("button", { name: "Start talking" })).toBeTruthy();
});

test("the mic button starts and stops talking too", () => {
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
  render(<FounderStory />);
  fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
  expect(FakeRecognizer.last!.start).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Stop talking" }));
  expect(FakeRecognizer.last!.stop).toHaveBeenCalled();
});

test("a blocked microphone says how to fix it", () => {
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
  render(<FounderStory />);
  fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
  act(() => FakeRecognizer.last!.onerror?.({ error: "not-allowed" }));
  expect(screen.getByRole("alert").textContent).toMatch(/blocked the microphone/);
});

test("in a browser without speech-to-text there's no mic, and ⌘D is left alone", () => {
  render(<FounderStory />);
  expect(screen.queryByRole("button", { name: "Start talking" })).toBeNull();
  expect(screen.getByText(/Talking works in Chrome, Edge or Safari/)).toBeTruthy();
  expect(fireEvent.keyDown(window, { key: "d", metaKey: true })).toBe(true);
});

test("if the browser stops listening while you hold ⌘D, it stays off instead of flickering back on", () => {
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
  render(<FounderStory />);
  fireEvent.keyDown(window, { key: "d", metaKey: true });
  const first = FakeRecognizer.last!;
  act(() => {
    first.onerror?.({ error: "network" });
    first.onend?.();
  });

  fireEvent.keyDown(window, { key: "d", metaKey: true, repeat: true }); // still holding
  expect(FakeRecognizer.last).toBe(first); // no new session
  expect(screen.getByRole("alert").textContent).toMatch(/speech service/); // and the reason stays on screen

  fireEvent.keyUp(window, { key: "Meta" });
  fireEvent.keyDown(window, { key: "d", metaKey: true }); // a fresh hold starts again
  expect(FakeRecognizer.last).not.toBe(first);
});
