import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Actor, Kind, QueueItem, Status } from "@hexxo/shared";
import {
  TransitionError, type AuditEntry, type Fact, type QueueStore, type TransitionDetails,
} from "./queueStore.js";
import { applyTransition, newItem } from "./itemRules.js";
import { SUPABASE_TIMEOUT_MS, timeLimitedFetch } from "../timeLimitedFetch.js";

/** A queue_items row. The database uses snake_case; this file is the only place that maps it. */
export type ItemRow = {
  id: string; week_of: string; agent: QueueItem["agent"]; kind: QueueItem["kind"];
  channel: QueueItem["channel"]; status: Status; scheduled_for: string;
  content: QueueItem["content"]; media: QueueItem["media"]; fingerprint: string;
  approved_fingerprint: string | null; approved_at: string | null; revision: number;
  edit_note: string | null; reject_reason: string | null; external_url: string | null;
  posted_at: string | null; last_error: string | null; created_at: string; updated_at: string;
};

export const toRow = (i: QueueItem): ItemRow => ({
  id: i.id, week_of: i.weekOf, agent: i.agent, kind: i.kind, channel: i.channel,
  status: i.status, scheduled_for: i.scheduledFor, content: i.content, media: i.media,
  fingerprint: i.fingerprint, approved_fingerprint: i.approvedFingerprint, approved_at: i.approvedAt,
  revision: i.revision, edit_note: i.editNote, reject_reason: i.rejectReason,
  external_url: i.externalUrl, posted_at: i.postedAt, last_error: i.lastError,
  created_at: i.createdAt, updated_at: i.updatedAt,
});

export const toItem = (r: ItemRow): QueueItem => ({
  id: r.id, weekOf: r.week_of, agent: r.agent, kind: r.kind, channel: r.channel,
  status: r.status, scheduledFor: r.scheduled_for, content: r.content, media: r.media,
  fingerprint: r.fingerprint, approvedFingerprint: r.approved_fingerprint, approvedAt: r.approved_at,
  revision: r.revision, editNote: r.edit_note, rejectReason: r.reject_reason,
  externalUrl: r.external_url, postedAt: r.posted_at, lastError: r.last_error,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

/** The columns any move can change. Only a redraft changes the content, so other moves don't re-send it. */
const moveColumns = (i: QueueItem) => ({
  status: i.status, approved_fingerprint: i.approvedFingerprint, approved_at: i.approvedAt,
  edit_note: i.editNote, reject_reason: i.rejectReason, external_url: i.externalUrl,
  posted_at: i.postedAt, last_error: i.lastError,
});

/** supabase-js returns errors instead of throwing them: either data and no error, or the reverse. */
function must<T>(res: { data: T; error: null } | { data: null; error: { message: string } }): T {
  if (res.error) throw new Error(`Supabase: ${res.error.message}`);
  return res.data;
}

/**
 * The real queue, in Supabase. Same rules as MemoryQueueStore (itemRules.ts);
 * the database trigger checks every move again and writes the history.
 * Uses the service_role key, so it must only ever run on the server.
 */
export class SupabaseQueueStore implements QueueStore {
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      // A hung call would otherwise freeze the posting timer. supabase-js retries reads 3 times
      // (1s, 2s, 4s apart), so a fully hung read gives up after about 47s; a save after 10s.
      global: { fetch: timeLimitedFetch(SUPABASE_TIMEOUT_MS) },
    });
  }

  async addDraft(input: unknown): Promise<QueueItem> {
    const item = await newItem(input);
    const row = must(await this.db.from("queue_items").insert(toRow(item)).select().single());
    if (!row) throw new Error("Supabase: the new draft wasn't returned after saving");
    return toItem(row);
  }

  async list(filter: { weekOf?: string; status?: Status; kind?: Kind; dueBy?: Date } = {}): Promise<QueueItem[]> {
    let query = this.db.from("queue_items").select("*").order("scheduled_for");
    if (filter.weekOf) query = query.eq("week_of", filter.weekOf);
    if (filter.status) query = query.eq("status", filter.status);
    if (filter.kind) query = query.eq("kind", filter.kind);
    if (filter.dueBy) query = query.lte("scheduled_for", filter.dueBy.toISOString());
    return (must(await query) as ItemRow[]).map(toItem);
  }

  async get(id: string): Promise<QueueItem | null> {
    const row = must(await this.db.from("queue_items").select("*").eq("id", id).maybeSingle());
    return row ? toItem(row) : null;
  }

  async transition(id: string, to: Status, by: Actor, details: TransitionDetails = {}): Promise<QueueItem> {
    const item = await this.get(id);
    if (!item) throw new TransitionError("not_found", "Item not found");
    const next = applyTransition(item, to, by, details, new Date().toISOString());

    // Saved only if nothing moved it since the read above (same status, and
    // for the sender's claim, still the version it checked). One statement,
    // so the trigger's rule check and history row happen with it or not at all.
    let update = this.db.from("queue_items")
      .update({
        ...moveColumns(next),
        ...(details.redraft && { content: next.content, fingerprint: next.fingerprint, revision: next.revision }),
        status_by: by, status_note: details.note?.trim() || null,
      })
      .eq("id", id)
      .eq("status", item.status);
    if (details.ifApprovedFingerprint !== undefined) {
      update = update.eq("approved_fingerprint", details.ifApprovedFingerprint);
    }
    const row = must(await update.select().maybeSingle());
    if (!row) throw new TransitionError("not_allowed", "It changed while this was being saved. Refresh and try again.");
    return toItem(row);
  }

  async audit(itemId: string): Promise<AuditEntry[]> {
    const rows = must(await this.db.from("queue_audit").select("*").eq("item_id", itemId).order("id"));
    return rows.map((r) => ({
      itemId: r.item_id, action: r.action, fromStatus: r.from_status, toStatus: r.to_status,
      fingerprint: r.fingerprint, actor: r.actor, at: r.at, note: r.note,
    }));
  }

  async facts(): Promise<Fact[]> {
    const rows = must(await this.db.from("business_facts").select("fact, last_day").order("id"));
    return rows.map((r) => ({ fact: r.fact, lastDay: r.last_day }));
  }
}
