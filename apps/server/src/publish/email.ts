import { PostByHand, SendRefused, type Sender } from "./senders.js";

const API = "https://api.resend.com";

/** Resend swaps this for each reader's own unsubscribe link, and takes them off the list when they click it. */
export const UNSUBSCRIBE_LINK = "{{{RESEND_UNSUBSCRIBE_URL}}}";

/** Resend's own reason for a "no". */
export async function reasonOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return body?.message ?? `HTTP ${res.status}`;
}

/** The id of the Resend list (Resend calls it a segment) with this name, or undefined if there's none. */
// shortcut: looks at the first 100 lists only; page through with `after` if a business ever has more.
export async function segmentId(apiKey: string, name: string, fetchFn: typeof fetch, signal?: AbortSignal): Promise<string | undefined> {
  const res = await fetchFn(`${API}/segments?limit=100`, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
  if (!res.ok) throw new Error(await reasonOf(res));
  const { data } = (await res.json()) as { data: Array<{ id: string; name: string }> };
  return data.find((s) => s.name === name)?.id;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Sends an approved email to everyone on the Resend list (Resend calls it a segment) named in
 * its `segment`. Resend leaves out anyone who unsubscribed. The whole list goes in one call, so
 * a send can't stop halfway with some people emailed and others not.
 * Before that call nothing is sent, so a failure there is a clear no. A send call that doesn't
 * answer clearly is a "not sure", and comes to you to check, so it can never go out twice.
 */
export function resendSender(apiKey: string, from: string, fetchFn: typeof fetch = fetch): Sender {
  const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  return async (item, signal) => {
    if (item.content.kind !== "email") throw new PostByHand("Only emails go out through Resend. Send this one yourself, then press Mark posted.");
    const { subject, html, text, segment } = item.content;
    // The law (CAN-SPAM) requires a working unsubscribe link in every marketing email.
    if (!html.includes(UNSUBSCRIBE_LINK)) {
      throw new PostByHand("This email has no unsubscribe link, so it wasn't sent. Add one and send it yourself, then press Mark posted.");
    }

    // 1. Find the list by name, and check someone is on it. Nothing is sent yet.
    let segment_id: string | undefined;
    let empty = false;
    try {
      segment_id = await segmentId(apiKey, segment, fetchFn, signal);
      if (segment_id) {
        const res = await fetchFn(`${API}/segments/${segment_id}/contacts?limit=1`, { headers, signal });
        if (!res.ok) throw new Error(await reasonOf(res));
        empty = ((await res.json()) as { data: unknown[] }).data.length === 0;
      }
    } catch (e) {
      throw new SendRefused(`Couldn't reach your Resend lists: ${errorText(e)}`);
    }
    if (!segment_id) {
      throw new PostByHand(`Resend has no list named "${segment}". Send this one yourself, then press Mark posted. For the next ones, make a segment called "${segment}" in Resend.`);
    }
    // An empty list (the hourly copy hasn't run, or keeps failing) would "send" to nobody and still show posted.
    if (empty) {
      throw new PostByHand(`Your Resend list "${segment}" has nobody on it, so nothing was sent. Check the dashboard's Newsletter list line, then send this one yourself and press Mark posted.`);
    }

    // 2. Create the broadcast and send it in the same call. A clear "no" means nothing went out.
    const res = await fetchFn(`${API}/broadcasts`, {
      method: "POST", headers, signal,
      body: JSON.stringify({ segment_id, from, subject, html, text, name: subject, send: true }),
    });
    if (res.status >= 400 && res.status < 500) throw new SendRefused(`Resend didn't send it: ${await reasonOf(res)}`);
    if (!res.ok) throw new Error(`Resend answered HTTP ${res.status} while sending`);
    // Resend doesn't document a link to one broadcast, so this opens the list of them.
    return { externalUrl: "https://resend.com/broadcasts" };
  };
}
