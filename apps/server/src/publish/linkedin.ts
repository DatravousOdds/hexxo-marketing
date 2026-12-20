import { setTimeout as delay } from "node:timers/promises";
import { CAPTION_LIMITS, postText } from "@hexxo/shared";
import type { ConnectionStore } from "../connections.js";
import { LINKEDIN_VERSION } from "../linkedinLogin.js";
import { makePicture } from "../picture.js";
import { PostByHand, SendRefused, type Sender } from "./senders.js";

const API = "https://api.linkedin.com/rest";

export function linkedinSender(connections: ConnectionStore, organizationId?: string, request: typeof fetch = fetch): Sender {
  return async ({ content }, signal) => {
    if (content.kind !== "post") throw new PostByHand("Only LinkedIn posts can publish automatically.");
    const text = postText(content);
    if (text.length > CAPTION_LIMITS.linkedin!) throw new PostByHand("Shorten the LinkedIn post to 3,000 characters including the link.");
    const account = await connections.get("linkedin");
    if (!account?.accessToken || !(Date.parse(account.expiresAt) > Date.now()) ||
        !/^urn:li:organization:\d+$/.test(account.accountId) ||
        (organizationId && account.accountId !== `urn:li:organization:${organizationId}`)) {
      throw new PostByHand("Reconnect your LinkedIn page for future posts. Post this one manually.");
    }
    const author = account.accountId;
    const Authorization = `Bearer ${account.accessToken}`;
    const headers = { Authorization, "LinkedIn-Version": LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0", "Content-Type": "application/json" };
    const post = (path: string, body: unknown) => request(API + path, {
      method: "POST", headers, signal, body: JSON.stringify(body), redirect: "error",
    });

    let image: string | undefined;
    if (content.picture) {
      // Nothing is public until POST /posts. Never silently drop an approved picture.
      try {
        const jpeg = await makePicture(content.picture);
        const init = await post("/images?action=initializeUpload", { initializeUploadRequest: { owner: author } });
        if (!init.ok) throw new SendRefused(`LinkedIn declined image setup (HTTP ${init.status}). Check page permissions.`);
        const { value } = await init.json() as { value: { image: string; uploadUrl: string } };
        const url = new URL(value.uploadUrl);
        if (url.protocol !== "https:" || !url.hostname.endsWith(".linkedin.com") || !value.image.startsWith("urn:li:image:")) throw new Error();
        const upload = await request(url, {
          method: "PUT", headers: { Authorization, "Content-Type": "image/jpeg" },
          body: new Uint8Array(jpeg), signal, redirect: "error",
        });
        if (!upload.ok) throw new SendRefused(`LinkedIn declined the picture (HTTP ${upload.status}).`);
        for (let attempt = 0; attempt < 10; attempt++) {
          const check = await request(`${API}/images/${encodeURIComponent(value.image)}`, { headers, signal });
          if (!check.ok) throw new SendRefused(`Could not verify the LinkedIn picture (HTTP ${check.status}).`);
          const { status } = await check.json() as { status: string };
          if (status === "AVAILABLE") { image = value.image; break; }
          if (status === "PROCESSING_FAILED") break;
          await delay(1500, undefined, { signal });
        }
        if (!image) throw new SendRefused("LinkedIn did not finish processing the picture. Retry later.");
      } catch (error) {
        if (error instanceof SendRefused) throw error;
        throw new SendRefused("Could not prepare the LinkedIn picture. Nothing was published.");
      }
    }

    const result = await post("/posts", {
      author, commentary: text.replace(/[\\|{}@\[\]()<>#*~]/g, "\\$&"),
      visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(image && { content: { media: { id: image } } }),
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
    });
    // A lost response or duplicate warning requires review before another attempt.
    if ([400, 401, 403, 404, 429].includes(result.status)) {
      throw new SendRefused(`LinkedIn refused the post (HTTP ${result.status}). Check your page connection before retrying.`);
    }
    if (result.status !== 201) throw new Error(`LinkedIn returned HTTP ${result.status}`);
    const id = result.headers.get("x-restli-id");
    return { externalUrl: id && /^urn:li:(share|ugcPost):\d+$/.test(id)
      ? `https://www.linkedin.com/feed/update/${id}/`
      : `https://www.linkedin.com/company/${author.split(":").pop()}/posts/` };
  };
}
