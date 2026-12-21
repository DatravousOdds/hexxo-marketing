import { sign } from "node:crypto";
import { z } from "zod";
import type { WriterStatus } from "@hexxo/shared";
import { reasonOf, segmentId } from "./publish/email.js";
import { timeLimitedFetch } from "./timeLimitedFetch.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const RESEND = "https://api.resend.com";
/** How often the Resend list is brought up to date, so a 10:00 newsletter has everyone who opted in by 9:00. */
export const SYNC_EVERY_MS = 60 * 60_000;
/** Resend allows 10 calls a second for the whole account. A pause before each call stays well under, leaving room for sends and pings. */
const RESEND_GAP_MS = 150;
const CALL_TIMEOUT_MS = 30_000;

/** The read-only key from Google Cloud: a service account with only the Cloud Datastore Viewer role. */
const ServiceAccountSchema = z.object({
  project_id: z.string().min(1), client_email: z.email(), private_key: z.string().includes("PRIVATE KEY"),
});
export type ServiceAccount = z.infer<typeof ServiceAccountSchema>;

/** The key in STORE_FIREBASE_SERVICE_ACCOUNT, or null if it's not set. A broken one stops the server, and the message never shows the key. */
export function serviceAccountFromEnv(raw = process.env.STORE_FIREBASE_SERVICE_ACCOUNT): ServiceAccount | null {
  if (!raw) return null;
  let json: unknown = null;
  try {
    json = JSON.parse(raw);
  } catch {
    // reported below
  }
  const account = ServiceAccountSchema.safeParse(json);
  if (!account.success) throw new Error("STORE_FIREBASE_SERVICE_ACCOUNT isn't a Google service account key. Paste the whole JSON file Google gave you.");
  return account.data;
}

/** A one-hour Google access token for the key. This is Google's documented sign-in for service accounts, done without a library. */
async function googleToken(account: ServiceAccount, fetchFn: typeof fetch, now: number): Promise<string> {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(now / 1000);
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: account.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: TOKEN_URL, iat, exp: iat + 3600,
  })}`;
  const signature = sign("RSA-SHA256", Buffer.from(unsigned), account.private_key).toString("base64url");
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  if (!res.ok) {
    const reason = ((await res.json().catch(() => null)) as { error_description?: string } | null)?.error_description;
    throw new Error(`Google didn't accept STORE_FIREBASE_SERVICE_ACCOUNT (HTTP ${res.status}${reason ? `: ${reason}` : ""})`);
  }
  return ((await res.json()) as { access_token: string }).access_token;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isTrue = (fieldPath: string) => ({ fieldFilter: { field: { fieldPath }, op: "EQUAL", value: { booleanValue: true } } });

/**
 * The emails of every customer who opted in, lowercased. The store's own rule: the newsletter switch in
 * their settings always wins, and the box they ticked at signup counts only if they never touched the switch.
 */
export async function newsletterEmails(
  account: ServiceAccount, fetchFn: typeof fetch = timeLimitedFetch(CALL_TIMEOUT_MS), now = Date.now(),
): Promise<Set<string>> {
  const token = await googleToken(account, fetchFn, now);
  // On userProfiles/{uid}, the store saves the switch as appSettings.newsletter and the signup box as notification.
  const res = await fetchFn(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/databases/(default)/documents:runQuery`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "userProfiles" }],
          where: { compositeFilter: { op: "OR", filters: [isTrue("appSettings.newsletter"), isTrue("notification")] } },
          select: { fields: [{ fieldPath: "email" }, { fieldPath: "appSettings.newsletter" }] }, // nothing else about the customer
        },
      }),
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as unknown;
    const reason = ((Array.isArray(body) ? body[0] : body) as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(`Firebase: ${reason ?? `HTTP ${res.status}`}`);
  }
  const rows = (await res.json()) as Array<{
    document?: { fields?: {
      email?: { stringValue?: string };
      appSettings?: { mapValue?: { fields?: { newsletter?: { booleanValue?: boolean } } } };
    } };
    error?: { message?: string };
  }>;
  // A streamed answer that fails partway ends with an error row. The rows before it are only some of the
  // subscribers, and syncing to them would take the rest off the list.
  const broken = rows.find((r) => r.error);
  if (broken) throw new Error(`Firebase stopped partway: ${broken.error?.message ?? "no reason given"}`);
  const emails = rows
    // Ticked the box at signup, then switched the newsletter off: that's a no.
    .filter((r) => r.document?.fields?.appSettings?.mapValue?.fields?.newsletter?.booleanValue !== false)
    .map((r) => r.document?.fields?.email?.stringValue?.trim().toLowerCase() ?? "");
  // The store's test accounts are on example.com. Mail there bounces, which hurts delivery to real customers.
  return new Set(emails.filter((e) => EMAIL.test(e) && !e.endsWith("@example.com")));
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Makes the Resend list match `emails`: adds anyone missing, and takes off anyone who isn't
 * opted in any more. Someone who unsubscribed through an email stays unsubscribed: Resend keeps that on
 * the person, and this never changes it. One person Resend won't take is counted and skipped, so they
 * can't hold up everyone after them.
 */
export async function syncList(
  apiKey: string, listName: string, emails: Set<string>,
  fetchFn: typeof fetch = timeLimitedFetch(CALL_TIMEOUT_MS), pause = wait,
): Promise<{ added: number; removed: number; failed: number; reason: string | null }> {
  const call = async (path: string, init: RequestInit = {}) => {
    await pause(RESEND_GAP_MS);
    return fetchFn(`${RESEND}${path}`, { ...init, headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" } });
  };
  const segment = await segmentId(apiKey, listName, fetchFn);
  if (!segment) throw new Error(`Resend has no segment named "${listName}". Make one in Resend.`);

  // Who's on the list now, 100 at a time.
  const onList = new Map<string, string>(); // email -> Resend's id for the person
  for (let after = ""; ;) {
    const res = await call(`/segments/${segment}/contacts?limit=100${after && `&after=${after}`}`);
    if (!res.ok) throw new Error(`Resend: ${await reasonOf(res)}`);
    const page = (await res.json()) as { has_more: boolean; data: Array<{ id: string; email: string }> };
    for (const c of page.data) onList.set(c.email.toLowerCase(), c.id);
    if (!page.has_more || page.data.length === 0) break;
    after = page.data.at(-1)!.id;
  }
  // An empty answer would take everyone off. A broken setting is far more likely than every customer leaving at once.
  if (emails.size === 0 && onList.size > 0) throw new Error("The store says no one has opted in, so the Resend list was left as it was.");

  let added = 0, removed = 0, failed = 0;
  let reason: string | null = null;
  for (const email of emails) {
    if (onList.has(email)) continue;
    // Someone Resend already knows is added as they are, so an unsubscribe stays. Anyone else is made new, on the list.
    let res = await call(`/contacts/${encodeURIComponent(email)}/segments/${segment}`, { method: "POST" });
    if (!res.ok) res = await call("/contacts", { method: "POST", body: JSON.stringify({ email, segments: [{ id: segment }] }) });
    if (res.ok) added++;
    else { failed++; reason ??= await reasonOf(res); }
  }
  for (const [email, id] of onList) {
    if (emails.has(email)) continue;
    const res = await call(`/contacts/${id}/segments/${segment}`, { method: "DELETE" });
    if (res.ok) removed++;
    else { failed++; reason ??= await reasonOf(res); }
  }
  return { added, removed, failed, reason };
}

/** Copies the customers who opted in into the Resend list now, then every hour. `problem` is why the last copy went wrong, for the dashboard. */
export function startSubscriberSync(account: ServiceAccount, apiKey: string, listName: string): { problem: () => WriterStatus["problem"] } {
  let problem: WriterStatus["problem"] = null;
  const run = async () => {
    try {
      const { added, removed, failed, reason } = await syncList(apiKey, listName, await newsletterEmails(account));
      console.log(`Newsletter list: ${added} added, ${removed} taken off${failed ? `, ${failed} skipped` : ""}`);
      problem = failed ? { at: new Date().toISOString(), message: `Resend wouldn't update ${failed} people on the list: ${reason}` } : null;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error(`Newsletter list: couldn't update it, trying again in an hour (${message})`);
      problem = { at: new Date().toISOString(), message };
    } finally {
      setTimeout(run, SYNC_EVERY_MS);
    }
  };
  void run();
  return { problem: () => problem };
}
