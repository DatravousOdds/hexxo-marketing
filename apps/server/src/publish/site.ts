import { PostByHand, type Sender } from "./senders.js";

/**
 * Puts a guide on your store. Nothing is sent anywhere: once it's marked posted,
 * /api/guides lists it and the store shows it. So it can't half-fail.
 */
export function siteSender(website: string): Sender {
  return async (item) => {
    if (item.content.kind !== "page") throw new PostByHand("Only guides go on the site by themselves. Add this one yourself, then press Mark posted.");
    return { externalUrl: new URL(item.content.path, website).href };
  };
}
