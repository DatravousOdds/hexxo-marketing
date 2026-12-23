import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { timeLimitedFetch } from "../timeLimitedFetch.js";

/** The public Supabase Storage folder (Supabase calls it a bucket) the small copies go in. Made by a migration. */
export const PHOTO_BUCKET = "newsletter-photos";
/** Twice the ~170px a product shows at in the email, so it stays sharp on phones. */
export const PHOTO_WIDTH = 400;
/** A full-size store photo that hasn't arrived by then keeps its original link. */
const PHOTO_TIMEOUT_MS = 20_000;

/** The link to a small copy of a photo, or the same link if no copy could be made. */
export type SmallPhoto = (src: string) => Promise<string>;

/**
 * Makes a small copy of a store photo in Supabase Storage and gives its public link.
 * Store photos are full size (about 10 MB for one newsletter); the copies are about 18 times smaller.
 * Any failure keeps the original photo: a heavier email beats no newsletter.
 */
export function supabasePhotos(url: string, serviceRoleKey: string, fetchFn: typeof fetch = timeLimitedFetch(PHOTO_TIMEOUT_MS)): SmallPhoto {
  const bucket = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchFn },
  }).storage.from(PHOTO_BUCKET);

  return async (src) => {
    try {
      const res = await fetchFn(src);
      if (!res.ok) throw new Error(`the store answered HTTP ${res.status}`);
      // A bigger picture would need more memory than the server has, so it keeps its original.
      const small = await sharp(Buffer.from(await res.arrayBuffer()), { limitInputPixels: 50_000_000 })
        .rotate() // turns phone photos the right way up
        .resize({ width: PHOTO_WIDTH, withoutEnlargement: true })
        .flatten({ background: "#ffffff" }) // see-through backgrounds would turn black in a JPEG
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer();
      // Named after the original link, so drafting again replaces the same file instead of adding one.
      const name = `${createHash("sha256").update(src).digest("hex").slice(0, 32)}.jpg`;
      const { error } = await bucket.upload(name, small, { contentType: "image/jpeg", upsert: true, cacheControl: "31536000" });
      if (error) throw error;
      return bucket.getPublicUrl(name).data.publicUrl;
    } catch (e) {
      console.error(`Newsletter: kept a full-size photo, couldn't make a small one (${e instanceof Error ? e.message : e})`);
      return src;
    }
  };
}
