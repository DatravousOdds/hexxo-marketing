/** Hashtags as they're posted. Older drafts may have them saved without the "#". */
export const hashtagLine = (hashtags: string[]) => hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");

/**
 * A post exactly as it goes out: caption, then hashtags, then the link, a blank line apart.
 * The dashboard's Copy button and the automatic posters both use this, so what's posted is what you approved.
 */
export function postText(post: { caption: string; hashtags: string[]; link?: string | undefined }): string {
  return [post.caption, hashtagLine(post.hashtags), post.link ?? ""].filter(Boolean).join("\n\n");
}
