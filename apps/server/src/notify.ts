import { timeLimitedFetch } from "./timeLimitedFetch.js";

/** Tells you something is waiting. It never throws: a failed ping mustn't undo or repeat the work it's about. */
export type Notify = (message: string) => Promise<void>;

const RESEND_TIMEOUT_MS = 15_000;

/**
 * Emails `to` through Resend. A failed send is logged with Resend's reason and not retried:
 * the drafts are on the dashboard either way.
 */
// shortcut: sends from Resend's shared address, which only delivers to your Resend account's own email; use an address on your domain once it's verified in Resend.
export function resendNotifier(
  apiKey: string, to: string, dashboardUrl: string, appName: string,
  fetchFn: typeof fetch = timeLimitedFetch(RESEND_TIMEOUT_MS),
): Notify {
  return async (message) => {
    try {
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${appName} <onboarding@resend.dev>`,
          to,
          subject: message,
          text: `${message}.\n\nApprove, edit or reject on your dashboard: ${dashboardUrl}`,
          html: `<p>${message}.</p><p><a href="${dashboardUrl}">Approve, edit or reject on your dashboard</a></p>`,
        }),
      });
      if (!res.ok) {
        const reason = ((await res.json().catch(() => null)) as { message?: string } | null)?.message;
        throw new Error(`HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
      }
      console.log(`Ping: emailed "${message}"`);
    } catch (e) {
      console.error(`Ping: couldn't email "${message}" (${e instanceof Error ? e.message : String(e)})`);
    }
  };
}
