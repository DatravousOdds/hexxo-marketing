import type { WriterStatus } from "@hexxo/shared";
import { timeLimitedFetch } from "./timeLimitedFetch.js";

/** Tells you something is waiting. It never throws: a failed ping mustn't undo or repeat the work it's about. */
export type Notify = (subject: string, details?: string) => Promise<void>;

const RESEND_TIMEOUT_MS = 15_000;

/**
 * Emails `to` through Resend. A failed send is logged with Resend's reason and not retried:
 * the posts are on the dashboard either way. `problem` is why the last one failed, for the dashboard.
 * Plain text only: the words in it come from posts and error messages, so they must never act as HTML.
 */
// shortcut: sends from Resend's shared address, which only delivers to your Resend account's own email; use an address on your domain once it's verified in Resend.
export function resendNotifier(
  apiKey: string, to: string, dashboardUrl: string, appName: string,
  fetchFn: typeof fetch = timeLimitedFetch(RESEND_TIMEOUT_MS),
): { notify: Notify; problem: () => WriterStatus["problem"] } {
  let problem: WriterStatus["problem"] = null;
  const notify: Notify = async (subject, details = subject) => {
    try {
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${appName} <onboarding@resend.dev>`,
          to,
          subject,
          text: `${details}\n\nOpen your dashboard: ${dashboardUrl}`,
        }),
      });
      if (!res.ok) {
        const reason = ((await res.json().catch(() => null)) as { message?: string } | null)?.message;
        throw new Error(`HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
      }
      console.log(`Ping: emailed "${subject}"`);
      problem = null;
    } catch (e) {
      const reason = `Resend: ${e instanceof Error ? e.message : String(e)}`;
      console.error(`Ping: couldn't email "${subject}" (${reason})`);
      problem = { at: new Date().toISOString(), message: reason };
    }
  };
  return { notify, problem: () => problem };
}
