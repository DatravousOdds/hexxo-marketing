import { CAPTION_LIMITS, postText } from "@hexxo/shared";
import type { ConnectionStore } from "../connections.js";
import { makePicture } from "../picture.js";
import type { SavePicture } from "./postPictures.js";
import { PostByHand, SendRefused, type Sender } from "./senders.js";

const API = "https://graph.threads.com/v1.0";
/** Meta asks for about 30 seconds between preparing a post and publishing it. */
export const PUBLISH_WAIT_MS = 30_000;

/** Threads' own reason for a "no". Never the request: it carries the access token. */
async function reasonOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? `HTTP ${res.status}`;
}

/** Waits, but stops early if the send's time limit runs out. */
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("Ran out of time")); }, { once: true });
});

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Posts an approved Threads post with your connected account, the way Meta's docs lay it out:
 * prepare it, wait, publish it, then look up its link. One it can't post (no connection, too long)
 * comes to you before anything is sent. Before "publish" nothing is public, so any
 * failure there is a clear no (it fails, with Retry). A publish that doesn't answer clearly is
 * a "not sure", and comes to you to check, so it can never go out twice.
 */
export function threadsSender(
  connections: ConnectionStore, savePicture: SavePicture, fetchFn: typeof fetch = fetch, wait = pause, now: () => number = Date.now,
): Sender {
  return async (item, signal) => {
    if (item.content.kind !== "post") throw new PostByHand("Only posts go to Threads by themselves. Post this one yourself, then press Mark posted.");
    const text = postText(item.content);
    const limit = CAPTION_LIMITS.threads!;
    if (text.length > limit) {
      throw new PostByHand(`This post is ${text.length} characters with its hashtags and link; Threads allows ${limit}. Shorten it and post it yourself, then press Mark posted.`);
    }
    const account = await connections.get("threads");
    if (!account || Date.parse(account.expiresAt) <= now()) {
      throw new PostByHand("Threads isn't connected. Post this one yourself, then press Mark posted. For the next ones, press Connect next to Threads.");
    }
    const token = account.accessToken;

    // 1. Prepare it, then wait as Meta asks. The post isn't public yet.
    // Threads fetches the picture from a public link. If that fails, the post fails: never silently drop an approved picture.
    let containerId: string;
    try {
      const { picture } = item.content;
      const media: Record<string, string> = picture ? {
        media_type: "IMAGE", image_url: await savePicture(await makePicture(picture)),
        alt_text: [picture.headline, picture.subline, ...(picture.points ?? [])].filter(Boolean).join(". "),
      } : { media_type: "TEXT" };
      const res = await fetchFn(`${API}/${account.accountId}/threads`, {
        method: "POST", signal, body: new URLSearchParams({ ...media, text, access_token: token }),
      });
      if (!res.ok) throw new Error(await reasonOf(res));
      ({ id: containerId } = (await res.json()) as { id: string });
      await wait(PUBLISH_WAIT_MS, signal);
    } catch (e) {
      throw new SendRefused(`Threads didn't take the post: ${errorText(e)}`);
    }

    // 2. Publish. A clear "no" from Threads fails it; no answer at all means not sure.
    const res = await fetchFn(`${API}/${account.accountId}/threads_publish`, {
      method: "POST", signal, body: new URLSearchParams({ creation_id: containerId, access_token: token }),
    });
    if (res.status >= 400 && res.status < 500) throw new SendRefused(`Threads didn't publish it: ${await reasonOf(res)}`);
    if (!res.ok) throw new Error(`Threads answered HTTP ${res.status} while publishing`);
    const { id } = (await res.json()) as { id: string };

    // 3. The link to the live post. It's already live, so if this fails, link to Threads itself.
    try {
      const look = await fetchFn(`${API}/${id}?fields=permalink&access_token=${encodeURIComponent(token)}`, { signal });
      const { permalink } = (await look.json()) as { permalink?: string };
      if (look.ok && permalink) return { externalUrl: permalink };
    } catch {
      // fall through
    }
    return { externalUrl: "https://www.threads.com/" };
  };
}
