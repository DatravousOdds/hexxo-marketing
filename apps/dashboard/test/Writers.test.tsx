import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// A stand-in for the server: starting to connect gives back Threads' Allow page.
const api = vi.hoisted(() => ({ startConnect: vi.fn(async (_path: string) => "https://threads.com/oauth/authorize?state=abc") }));
vi.mock("../src/api", () => api);

import { Writers } from "../src/components/Writers";

afterEach(cleanup);

test("shows which writers are on, and what's missing for one that's off", () => {
  render(<Writers writers={[
    { name: "Posts", on: true, detail: "Writes next week's posts every Sunday.", problem: null, connectPath: null },
    { name: "Newsletter", on: false, detail: "Add STORE_FIREBASE_API_KEY in Render > Environment to turn it on.", problem: null, connectPath: null },
  ]} />);
  const [newsletter, posts] = screen.getAllByRole("listitem"); // what needs you comes first
  expect(posts!.textContent).toBe("● Posts: on. Writes next week's posts every Sunday.");
  expect(newsletter!.textContent).toBe("○ Newsletter: off. Add STORE_FIREBASE_API_KEY in Render > Environment to turn it on.");
  expect(newsletter!.className).toContain("text-amber-300"); // stands out from the ones that are on
});

test("a writer that's on but failed its last try is in amber and says why", () => {
  render(<Writers writers={[{
    name: "Posts", on: true, detail: "Writes next week's posts every Sunday.",
    problem: { at: "2026-12-06T06:05:00.000Z", message: "Claude rejected the API key. Check ANTHROPIC_API_KEY." }, connectPath: null,
  }]} />);
  const posts = screen.getByRole("listitem");
  expect(posts.textContent).toMatch(/^● Posts: on\. Writes next week's posts every Sunday\. Last try failed .+: Claude rejected the API key\. Check ANTHROPIC_API_KEY\.$/);
  expect(posts.className).toContain("text-amber-300");
});

test("Connect asks the server where to go, then sends you to Threads' Allow page", async () => {
  const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
  render(<Writers writers={[{ name: "Threads", on: false, detail: "Not connected.", problem: null, connectPath: "/threads/connect" }]} />);

  fireEvent.click(screen.getByRole("button", { name: "Connect" }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://threads.com/oauth/authorize?state=abc"));
  expect(api.startConnect).toHaveBeenCalledWith("/threads/connect");
  assign.mockRestore();
});

test("once connected, the button offers to connect again; lines without one have no button", () => {
  render(<Writers writers={[
    { name: "Threads", on: true, detail: "Connected until Jan 31.", problem: null, connectPath: "/threads/connect" },
    { name: "Posts", on: true, detail: "Writes next week's posts every Sunday.", problem: null, connectPath: null },
  ]} />);
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Connect again"]);
});

test("everything fine folds into one line, closed, with the networks' logos", () => {
  const { container } = render(<Writers writers={[
    { name: "Posts", on: true, detail: "Writes next week's posts every Sunday.", problem: null, connectPath: null },
    { name: "Threads", on: true, detail: "Connected until Jan 31.", problem: null, connectPath: "/threads/connect" },
  ]} />);
  expect(container.querySelector("details")!.open).toBe(false);
  expect(container.querySelector("summary")!.textContent).toBe("Everything's running");
  expect(container.querySelectorAll("summary span[aria-hidden] svg")).toHaveLength(1); // Threads has a logo, Posts doesn't
  expect(screen.queryByRole("heading")).toBeNull();
});

test("what needs you stays outside the fold, even if it's on but failing", () => {
  const { container } = render(<Writers writers={[
    { name: "Posts", on: true, detail: "Writes posts.", problem: { at: "2026-12-06T06:05:00.000Z", message: "Claude rejected the API key." }, connectPath: null },
    { name: "Videos", on: true, detail: "Writes scripts.", problem: null, connectPath: null },
    { name: "LinkedIn", on: false, detail: "Not connected.", problem: null, connectPath: "/linkedin/connect" },
  ]} />);
  expect(screen.getByRole("heading").textContent).toBe("2 things need you");
  expect(container.querySelector("summary")!.textContent).toBe("1 running fine");
  const folded = container.querySelector("details")!.textContent;
  expect(folded).toContain("Videos: on.");
  expect(folded).not.toContain("Posts");
  expect(folded).not.toContain("LinkedIn");
});
