import { afterEach, expect, test } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Writers } from "../src/components/Writers";

afterEach(cleanup);

test("shows which writers are on, and what's missing for one that's off", () => {
  render(<Writers writers={[
    { name: "Posts", on: true, detail: "Writes next week's posts every Sunday.", problem: null },
    { name: "Newsletter", on: false, detail: "Add STORE_FIREBASE_API_KEY in Render > Environment to turn it on.", problem: null },
  ]} />);
  const [posts, newsletter] = screen.getAllByRole("listitem");
  expect(posts!.textContent).toBe("● Posts: on. Writes next week's posts every Sunday.");
  expect(newsletter!.textContent).toBe("○ Newsletter: off. Add STORE_FIREBASE_API_KEY in Render > Environment to turn it on.");
  expect(newsletter!.className).toContain("text-amber-300"); // stands out from the ones that are on
});

test("a writer that's on but failed its last try is in amber and says why", () => {
  render(<Writers writers={[{
    name: "Posts", on: true, detail: "Writes next week's posts every Sunday.",
    problem: { at: "2026-12-06T06:05:00.000Z", message: "Claude rejected the API key. Check ANTHROPIC_API_KEY." },
  }]} />);
  const posts = screen.getByRole("listitem");
  expect(posts.textContent).toMatch(/^● Posts: on\. Writes next week's posts every Sunday\. Last try failed .+: Claude rejected the API key\. Check ANTHROPIC_API_KEY\.$/);
  expect(posts.className).toContain("text-amber-300");
});
