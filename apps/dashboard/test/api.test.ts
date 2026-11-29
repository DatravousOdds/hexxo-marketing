import { afterEach, beforeEach, expect, test, vi } from "vitest";

// A stand-in for the sign-in module: the token to send, and whether sign-in is set up.
// Tests never read apps/dashboard/.env or call Supabase.
const auth = vi.hoisted(() => ({
  setUp: true,
  signOut: vi.fn(async (_: { scope: string }) => ({ error: null })),
}));
vi.mock("../src/auth", () => ({
  get supabase() {
    return auth.setUp ? { auth: { signOut: auth.signOut } } : null;
  },
  accessToken: async () => (auth.setUp ? "token-123" : null),
}));

import { fetchQueue } from "../src/api";

const serverReplies = (status: number, body: unknown) => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

beforeEach(() => {
  auth.setUp = true;
  auth.signOut.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

test("sends your sign-in with each request", async () => {
  const fetch = serverReplies(200, []);
  await fetchQueue();
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe("/api/queue");
  expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer token-123");
});

test("a sign-in the server rejects signs this browser out, so the sign-in screen shows", async () => {
  serverReplies(401, { error: "Your sign-in has expired. Sign in again." });
  await expect(fetchQueue()).rejects.toThrow("Your sign-in has expired");
  expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
});

test("without sign-in set up here, a 401 says what's missing instead of signing out", async () => {
  auth.setUp = false;
  serverReplies(401, { error: "Sign in to use the dashboard" });
  await expect(fetchQueue()).rejects.toThrow("isn't set up for one");
  expect(auth.signOut).not.toHaveBeenCalled();
});

test("other server errors show the server's message and keep you signed in", async () => {
  serverReplies(500, { error: "Something went wrong" });
  await expect(fetchQueue()).rejects.toThrow("Something went wrong");
  expect(auth.signOut).not.toHaveBeenCalled();
});

test("a reply in the wrong shape is one clear error, not a blank card", async () => {
  serverReplies(200, [{ id: "not-a-post" }]);
  await expect(fetchQueue()).rejects.toThrow();
});
