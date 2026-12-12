import { z } from "zod";
import { QueueItemSchema, WriterStatusSchema, type QueueItem, type Status, type WriterStatus } from "@hexxo/shared";
import { accessToken, supabase } from "./auth";

// The dashboard checks what the server sends with the same schema the server
// uses, so a shape mismatch shows up as one clear error, not a blank card.

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const token = await accessToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  // The server no longer accepts this sign-in: sign out so the sign-in screen shows.
  // Without sign-in set up here there's no screen to show, so say what's missing instead.
  if (res.status === 401) {
    if (!supabase) throw new Error("The server needs a sign-in, but this dashboard isn't set up for one. Create apps/dashboard/.env from .env.example and restart the dashboard.");
    await supabase.auth.signOut({ scope: "local" }); // just clear this browser's stale sign-in; no call to Supabase
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (body as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    throw new Error(message);
  }
  return schema.parse(body);
}

export function fetchQueue(weekOf?: string): Promise<QueueItem[]> {
  const qs = weekOf ? `?weekOf=${encodeURIComponent(weekOf)}` : "";
  return request(`/queue${qs}`, z.array(QueueItemSchema));
}

export function moveItem(id: string, to: Status, note?: string): Promise<QueueItem> {
  return request(`/queue/${encodeURIComponent(id)}/transition`, QueueItemSchema, {
    method: "POST",
    body: JSON.stringify({ to, note }),
  });
}

/**
 * A post's picture, as a link that lives in this page (an <img> can't send your sign-in itself).
 * Free it with URL.revokeObjectURL when the card stops showing it.
 */
export async function fetchPicture(id: string): Promise<string> {
  const token = await accessToken();
  const res = await fetch(`/api/queue/${encodeURIComponent(id)}/picture`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return URL.createObjectURL(await res.blob());
}

export function fetchStatus(): Promise<WriterStatus[]> {
  return request("/status", z.array(WriterStatusSchema));
}

/** Starts connecting an account (like Threads): gives back the network's Allow page to send the browser to. */
export async function startConnect(path: string): Promise<string> {
  return (await request(path, z.object({ url: z.url({ protocol: /^https$/ }) }), { method: "POST" })).url;
}
