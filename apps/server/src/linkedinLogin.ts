import { randomUUID } from "node:crypto";
import type { WriterLine, WriterStatus } from "@hexxo/shared";
import type { Connection, ConnectionStore } from "./connections.js";
import { timeLimitedFetch } from "./timeLimitedFetch.js";

/** Your LinkedIn app's Client ID and secret (Auth tab), and the address LinkedIn sends you back to (listed there too). */
export type LinkedInApp = { organizationId?: string | undefined; clientId: string; clientSecret: string; redirectUri: string };

const LINKEDIN_TIMEOUT_MS = 15_000;
const STATE_TTL_MS = 10 * 60_000; // time to click Allow on LinkedIn's page
// Post as your page, and find which page you run. Nothing else.
const SCOPES = "w_organization_social rw_organization_admin";
/** LinkedIn refuses calls without a version. This one works until November 16, 2027. */
export const LINKEDIN_VERSION = "202611";

/** LinkedIn's reason, never the request: it carries the app secret or a token. */
async function failure(res: Response, step: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error_description?: string; message?: string } | null;
  const reason = body?.error_description ?? body?.message;
  return new Error(`LinkedIn: couldn't ${step} (HTTP ${res.status}${reason ? `: ${reason}` : ""})`);
}

/**
 * Connecting your LinkedIn page, the official way: you click Allow on LinkedIn's own page,
 * and the app gets access to post as the page you run. It never sees your password.
 * shortcut: no renewing. LinkedIn gives refresh tokens only to some apps, so you press Connect
 * again every 60 days; add renewing if this app turns out to get them.
 */
export function linkedinLogin(
  app: LinkedInApp, connections: ConnectionStore,
  fetchFn: typeof fetch = timeLimitedFetch(LINKEDIN_TIMEOUT_MS), now: () => number = Date.now,
) {
  // shortcut: kept in memory, so a restart in the middle of connecting means clicking Connect again.
  const pending = new Map<string, number>(); // one-time code → when it stops working
  let problem: WriterStatus["problem"] = null; // why the last try to connect failed, for the dashboard

  return {
    /** LinkedIn's Allow page. The one-time `state` proves the reply comes from a Connect you clicked. */
    start(): string {
      for (const [state, until] of pending) if (until < now()) pending.delete(state);
      const state = randomUUID();
      pending.set(state, now() + STATE_TTL_MS);
      const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
      url.search = new URLSearchParams({
        response_type: "code", client_id: app.clientId, redirect_uri: app.redirectUri, state, scope: SCOPES,
      }).toString().replaceAll("+", "%20"); // LinkedIn's docs send the spaces between scopes as %20
      return url.href;
    },

    /** Why the last try to connect failed, or null. */
    problem: () => problem,

    /** LinkedIn sent you back: connects, and remembers why if it couldn't. */
    async finish(query: Record<string, unknown>): Promise<void> {
      try {
        await connect(query);
        problem = null;
      } catch (e) {
        problem = { at: new Date(now()).toISOString(), message: e instanceof Error ? e.message : String(e) };
        throw e;
      }
    },
  };

  /** Checks the one-time state, turns the code into 60-day access, finds your page, and saves both. */
  async function connect(query: Record<string, unknown>): Promise<void> {
    const state = typeof query.state === "string" ? query.state : "";
    const until = pending.get(state);
    pending.delete(state); // each one works once
    if (until === undefined || until < now()) throw new Error("LinkedIn: this connect link is old or wasn't started here. Click Connect again.");
    if (typeof query.code !== "string") {
      // Pressing Cancel comes back as user_cancelled_login or user_cancelled_authorize. Any other error is LinkedIn saying no.
      const refused = typeof query.error === "string" && !query.error.startsWith("user_cancelled");
      if (refused) throw new Error(`LinkedIn refused to connect: ${typeof query.error_description === "string" ? query.error_description : query.error}`);
      throw new Error("LinkedIn: you didn't allow access, so nothing was connected.");
    }

    const res = await fetchFn("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code", code: query.code,
        client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: app.redirectUri,
      }),
    });
    if (!res.ok) throw await failure(res, "finish connecting");
    const { access_token: token, expires_in: lasts, scope } = (await res.json()) as { access_token: string; expires_in: number; scope?: string };
    if (!token || !(lasts > 0) || (scope && !SCOPES.split(" ").every((s) => scope.split(/[, ]+/).includes(s)))) {
      throw new Error("LinkedIn did not grant the required page access. Check the app permissions and reconnect.");
    }

    // Posts go out as the page, so find the one you're an admin of.
    const acl = await fetchFn("https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED", {
      headers: { Authorization: `Bearer ${token}`, "LinkedIn-Version": LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0" },
    });
    if (!acl.ok) throw await failure(acl, "find the page you run");
    // LinkedIn's own examples name this field both ways.
    const { elements = [] } = (await acl.json()) as { elements?: Array<{ organization?: string; organizationTarget?: string }> };
    const pages = [...new Set(elements.map((e) => e.organization ?? e.organizationTarget).filter((p): p is string => Boolean(p)))];
    const target = app.organizationId ? `urn:li:organization:${app.organizationId}` : pages[0];
    if (app.organizationId && !pages.includes(target!)) throw new Error("LinkedIn: you need admin access to the configured page.");
    if (pages.length === 0) throw new Error("LinkedIn: this account isn't an admin of any page, so there's nothing to post as.");
    if (!app.organizationId && pages.length > 1) throw new Error(`LinkedIn: this account is an admin of ${pages.length} pages, so set LINKEDIN_ORGANIZATION_ID to your numeric page ID and reconnect.`);

    await connections.save({
      channel: "linkedin", accountId: target!, accessToken: token, // like urn:li:organization:123, the author of each post
      expiresAt: new Date(now() + lasts * 1000).toISOString(),
    });
  }
}

type LineSetup = { organizationId?: string | undefined; live: boolean; supabase: boolean; appSettings: boolean; online: boolean; redirectUri: string; timeZone: string };

/** The LinkedIn line, reading the saved connection. If it can't be read, only this line says so. */
export async function currentLinkedInLine(
  setup: LineSetup, connections: ConnectionStore | null, problem: WriterStatus["problem"], now: Date,
): Promise<WriterLine> {
  try {
    return linkedinLine(setup, (await connections?.get("linkedin")) ?? null, problem, now);
  } catch (e) {
    return {
      name: "LinkedIn", on: false, detail: "Couldn't read the connection. If you haven't yet, run the newest Supabase setup file.",
      problem: { at: now.toISOString(), message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/** The LinkedIn line on the dashboard: whether it's connected, and what to do if not. */
export function linkedinLine(setup: LineSetup, connection: Connection | null, problem: WriterStatus["problem"], now: Date): WriterLine {
  const name = "LinkedIn";
  if (!setup.supabase) return { name, on: false, detail: "Runs only when the queue is saved in Supabase." };
  if (!setup.appSettings) {
    return { name, on: false, detail: `Add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET ${setup.online ? "in Render > Environment" : "to apps/server/.env"} to turn it on.` };
  }
  const connect = { connectPath: "/linkedin/connect", problem };
  if (!connection) return { name, on: false, detail: `Not connected, so approved posts come to you. Your LinkedIn app's redirect URL must be ${setup.redirectUri}`, ...connect };
  if (setup.organizationId && connection.accountId !== `urn:li:organization:${setup.organizationId}`) {
    return { name, on: false, detail: "The saved page differs from the configured page. Connect again.", ...connect };
  }
  if (!(Date.parse(connection.expiresAt) > now.getTime())) return { name, on: false, detail: "The access ran out, so approved posts come to you. Connect again.", ...connect };
  const until = new Date(connection.expiresAt).toLocaleDateString("en-US", { timeZone: setup.timeZone, month: "short", day: "numeric" });
  const action = setup.live ? "Approved posts publish automatically at their scheduled time." : "Automatic posting is off (PUBLISH_LIVE).";
  return { name, on: setup.live, detail: `Connected to your page until ${until} (page ${connection.accountId.split(":").pop()}). Reconnect before then. ${action}`, ...connect };
}
