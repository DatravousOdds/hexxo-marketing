import { z } from "zod";
import { QueueItemSchema, type QueueItem, type Status } from "@hexxo/shared";

// The dashboard checks what the server sends with the same schema the server
// uses, so a shape mismatch shows up as one clear error, not a blank card.

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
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
