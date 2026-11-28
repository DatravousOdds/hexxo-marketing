import type { Channel, Kind } from "./enums.js";
import type { Content } from "./content.js";
import type { QueueItem } from "./queueItem.js";

/** Exactly what the public sees, and when and where it goes out. Nothing else. */
export type FingerprintInput = {
  kind: Kind;
  channel: Channel;
  scheduledFor: string;
  content: Content;
  mediaSha256: string[]; // in display order
};

/**
 * JSON with keys sorted at every level. Plain JSON.stringify keeps insertion
 * order, so the same content built in a different order would hash
 * differently and break your approval for no reason.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined) // match JSON.stringify: undefined keys vanish
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * SHA-256 hex of the canonical form. Uses Web Crypto, which exists in both
 * Node 22 and the browser, so server and dashboard compute the same value.
 */
export async function fingerprint(input: FingerprintInput): Promise<string> {
  const normalized = {
    ...input,
    // "2026-12-01T09:00:00-06:00" and "...15:00:00Z" are the same moment.
    scheduledFor: new Date(input.scheduledFor).toISOString(),
  };
  const bytes = new TextEncoder().encode(canonicalJson(normalized));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Computes an item's fingerprint from its current fields. addDraft and the
 * gate both call this, so they always build the hash input the same way.
 * It copies the public fields one by one, so editing weekOf or agent never
 * cancels an approval.
 */
export function fingerprintOf(
  item: Pick<QueueItem, "kind" | "channel" | "scheduledFor" | "content" | "media">,
): Promise<string> {
  return fingerprint({
    kind: item.kind,
    channel: item.channel,
    scheduledFor: item.scheduledFor,
    content: item.content,
    mediaSha256: [...item.media].sort((a, b) => a.position - b.position).map((m) => m.sha256),
  });
}
