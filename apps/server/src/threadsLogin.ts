import { randomUUID } from "node:crypto";
import type { WriterLine, WriterStatus } from "@hexxo/shared";
import type { Connection, ConnectionStore } from "./connections.js";
import { timeLimitedFetch } from "./timeLimitedFetch.js";

/** Your Meta app's Threads settings, and the address Threads sends you back to (registered in the app). */
export type ThreadsApp = { appId: string; appSecret: string; redirectUri: string };

const THREADS_TIMEOUT_MS = 15_000;
const STATE_TTL_MS = 10 * 60_000; // time to click Allow on Threads' page
/** How often the server checks whether the access needs renewing. */
export const RENEW_CHECK_MS = 24 * 60 * 60_000;
// Renewing starts 60 days over. At a week old (Meta needs at least a day), that leaves 53 daily tries if one fails.
const RENEW_WITH_LEFT_MS = 53 * 24 * 60 * 60_000;
// Read your profile, and publish posts. Nothing else: no replies, no deleting, no insights.
const SCOPES = "threads_basic,threads_content_publish";

/** What Threads answers with when it gives or renews 60-day access. */
type LongToken = { access_token: string; expires_in: number };

/** Threads' error reason, never the request: its address and form carry the app secret and tokens. */
async function failure(res: Response, step: string): Promise<Error> {
  const reason = ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
  return new Error(`Threads: couldn't ${step} (HTTP ${res.status}${reason ? `: ${reason}` : ""})`);
}

/**
 * Connecting your Threads account, the official way: you click Allow on Threads' own page,
 * and the app gets access to read your profile and publish. It never sees your password.
 */
export function threadsLogin(
  app: ThreadsApp, connections: ConnectionStore,
  fetchFn: typeof fetch = timeLimitedFetch(THREADS_TIMEOUT_MS), now: () => number = Date.now,
) {
  // shortcut: kept in memory, so a restart in the middle of connecting means clicking Connect again.
  const pending = new Map<string, number>(); // one-time code → when it stops working
  let problem: WriterStatus["problem"] = null; // why the last try to connect failed, for the dashboard

  return {
    /** Threads' Allow page for your account. The one-time `state` proves the reply comes from a Connect you clicked. */
    start(): string {
      for (const [state, until] of pending) if (until < now()) pending.delete(state);
      const state = randomUUID();
      pending.set(state, now() + STATE_TTL_MS);
      const url = new URL("https://threads.com/oauth/authorize");
      url.search = new URLSearchParams({
        client_id: app.appId, redirect_uri: app.redirectUri, scope: SCOPES, response_type: "code", state,
      }).toString();
      return url.href;
    },

    /** Why the last try to connect failed, or null. */
    problem: () => problem,

    /** Threads sent you back: connects, and remembers why if it couldn't. */
    async finish(query: Record<string, unknown>): Promise<void> {
      try {
        await connect(query);
        problem = null;
      } catch (e) {
        remember(e);
        throw e;
      }
    },

    /** Renews access that's a week old, so it never runs out. Never throws: the dashboard says why, and tomorrow's check tries again. */
    async renew(): Promise<void> {
      try {
        const current = await connections.get("threads");
        const left = current ? Date.parse(current.expiresAt) - now() : 0;
        if (current && left > 0 && left <= RENEW_WITH_LEFT_MS) { // Threads won't renew access that already ran out
          const url = new URL("https://graph.threads.com/refresh_access_token");
          url.search = new URLSearchParams({ grant_type: "th_refresh_token", access_token: current.accessToken }).toString();
          const res = await fetchFn(url);
          if (!res.ok) throw await failure(res, "renew the access");
          await save(current.accountId, await res.json() as LongToken);
        }
        problem = null;
      } catch (e) {
        remember(e);
        console.error(problem?.message);
      }
    },
  };

  function remember(e: unknown) {
    problem = { at: new Date(now()).toISOString(), message: e instanceof Error ? e.message : String(e) };
  }

  async function save(accountId: string, { access_token, expires_in }: LongToken): Promise<void> {
    await connections.save({
      channel: "threads", accountId, accessToken: access_token,
      expiresAt: new Date(now() + expires_in * 1000).toISOString(),
    });
  }

  /** Checks the one-time state, turns the code into 60-day access, and saves it. */
  async function connect(query: Record<string, unknown>): Promise<void> {
    const state = typeof query.state === "string" ? query.state : "";
    const until = pending.get(state);
    pending.delete(state); // each one works once
    if (until === undefined || until < now()) throw new Error("Threads: this connect link is old or wasn't started here. Click Connect again.");
    if (typeof query.code !== "string") throw new Error("Threads: you didn't allow access, so nothing was connected.");

    // The code becomes an hour-long token...
    const short = await fetchFn("https://graph.threads.com/oauth/access_token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: app.appId, client_secret: app.appSecret, grant_type: "authorization_code",
        redirect_uri: app.redirectUri, code: query.code,
      }),
    });
    if (!short.ok) throw await failure(short, "finish connecting");
    const { access_token: hourToken } = (await short.json()) as { access_token: string };

    // ...which is swapped for one that lasts 60 days.
    const exchange = new URL("https://graph.threads.com/access_token");
    exchange.search = new URLSearchParams({ grant_type: "th_exchange_token", client_secret: app.appSecret, access_token: hourToken }).toString();
    const long = await fetchFn(exchange);
    if (!long.ok) throw await failure(long, "get lasting access");
    const lasting = await long.json() as LongToken;

    // The account ID comes from your profile, as text. The code step's user_id is a number, and JavaScript rounds 17-digit numbers.
    const me = new URL("https://graph.threads.com/v1.0/me");
    me.search = new URLSearchParams({ fields: "id", access_token: lasting.access_token }).toString();
    const profile = await fetchFn(me);
    if (!profile.ok) throw await failure(profile, "read your account");
    const { id } = (await profile.json()) as { id: string };
    await save(id, lasting);
  }
}

type LineSetup = { supabase: boolean; appSettings: boolean; live: boolean; online: boolean; redirectUri: string; timeZone: string };

/**
 * The Threads line, reading the saved connection. If it can't be read (say the Supabase
 * setup file hasn't been run yet), only this line says so; the rest of the list still shows.
 */
export async function currentThreadsLine(
  setup: LineSetup, connections: ConnectionStore | null, problem: WriterStatus["problem"], now: Date,
): Promise<WriterLine> {
  try {
    return threadsLine(setup, (await connections?.get("threads")) ?? null, problem, now);
  } catch (e) {
    return {
      name: "Threads", on: false, detail: "Couldn't read the connection. If you haven't yet, run the newest Supabase setup file.",
      problem: { at: now.toISOString(), message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/** The Threads line on the dashboard: whether it posts by itself, and what to do if not. */
export function threadsLine(
  setup: LineSetup,
  connection: Connection | null, problem: WriterStatus["problem"], now: Date,
): WriterLine {
  const name = "Threads";
  if (!setup.supabase) return { name, on: false, detail: "Runs only when the queue is saved in Supabase." };
  if (!setup.appSettings) {
    return { name, on: false, detail: `Add THREADS_APP_ID and THREADS_APP_SECRET ${setup.online ? "in Render > Environment" : "to apps/server/.env"} to turn it on.` };
  }
  const connect = { connectPath: "/threads/connect", problem };
  if (!connection) return { name, on: false, detail: `Not connected, so approved posts come to you. Your Meta app's redirect address must be ${setup.redirectUri}`, ...connect };
  if (Date.parse(connection.expiresAt) <= now.getTime()) return { name, on: false, detail: "The access ran out, so approved posts come to you. Connect again.", ...connect };
  const until = new Date(connection.expiresAt).toLocaleDateString("en-US", { timeZone: setup.timeZone, month: "short", day: "numeric" });
  if (!setup.live) {
    return { name, on: false, detail: `Connected, but real posting is off, so approved posts come to you. Set PUBLISH_LIVE to true in ${setup.online ? "Render > Environment" : "apps/server/.env"}.`, ...connect };
  }
  return { name, on: true, detail: `Posts what you approve by itself. Connected until ${until}, and renews itself.`, ...connect };
}
