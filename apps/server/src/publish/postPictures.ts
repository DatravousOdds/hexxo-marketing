import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { PHOTO_BUCKET } from "../agents/newsletterPhotos.js";
import { timeLimitedFetch } from "../timeLimitedFetch.js";

const SAVE_TIMEOUT_MS = 20_000;

/** Saves a post's picture where anyone can open it, and gives its link. Throws if it can't. */
export type SavePicture = (jpeg: Buffer) => Promise<string>;

/**
 * For networks that fetch a picture from a link instead of taking the file. Call it only for an
 * approved post that's going out: the link is public. Shares the newsletter's public folder.
 */
export function supabasePictures(url: string, serviceRoleKey: string, fetchFn: typeof fetch = timeLimitedFetch(SAVE_TIMEOUT_MS)): SavePicture {
  const bucket = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchFn },
  }).storage.from(PHOTO_BUCKET);

  return async (jpeg) => {
    // Named after the picture itself, so a Retry replaces the same file instead of adding one.
    const name = `posts/${createHash("sha256").update(jpeg).digest("hex").slice(0, 32)}.jpg`;
    const { error } = await bucket.upload(name, jpeg, { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
    return bucket.getPublicUrl(name).data.publicUrl;
  };
}
