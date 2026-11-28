import { randomUUID } from "node:crypto";
import {
  DraftInputSchema, canTransition, fingerprintOf,
  type Actor, type DraftInput, type QueueItem, type Status,
} from "@hexxo/shared";
import {
  TransitionError, type AuditEntry, type QueueStore, type TransitionDetails,
} from "./queueStore.js";

/** Development store: data lives in this process and resets on restart. */
export class MemoryQueueStore implements QueueStore {
  private items = new Map<string, QueueItem>();
  private log: AuditEntry[] = [];

  /** Same entry point agents will use: validate, fingerprint, save as pending. */
  async addDraft(input: unknown): Promise<QueueItem> {
    const draft: DraftInput = DraftInputSchema.parse(input);
    const now = new Date().toISOString();
    const media = draft.media.map((m) => ({ ...m, id: randomUUID() }));
    const item: QueueItem = {
      id: randomUUID(),
      weekOf: draft.weekOf,
      agent: draft.agent,
      kind: draft.content.kind,
      channel: draft.channel,
      status: "pending",
      scheduledFor: draft.scheduledFor,
      content: draft.content,
      media,
      fingerprint: await fingerprintOf({ ...draft, kind: draft.content.kind, media }),
      approvedFingerprint: null,
      approvedAt: null,
      revision: 1,
      editNote: null,
      rejectReason: null,
      externalUrl: null,
      postedAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.items.set(item.id, item);
    return structuredClone(item);
  }

  async list(filter: { weekOf?: string; status?: Status; dueBy?: Date } = {}): Promise<QueueItem[]> {
    return [...this.items.values()]
      .filter((i) => !filter.weekOf || i.weekOf === filter.weekOf)
      .filter((i) => !filter.status || i.status === filter.status)
      .filter((i) => !filter.dueBy || Date.parse(i.scheduledFor) <= filter.dueBy.getTime())
      .sort((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))
      .map((i) => structuredClone(i)); // callers can't mutate the store by accident
  }

  async get(id: string): Promise<QueueItem | null> {
    const item = this.items.get(id);
    return item ? structuredClone(item) : null;
  }

  async transition(id: string, to: Status, by: Actor, details: TransitionDetails = {}): Promise<QueueItem> {
    const item = this.items.get(id);
    if (!item) throw new TransitionError("not_found", "Item not found");

    const from = item.status;
    if (!canTransition(from, to, by)) {
      throw new TransitionError("not_allowed", `${by} can't move an item from ${from} to ${to}`);
    }
    const trimmed = details.note?.trim() || null;
    if (to === "revising" && !trimmed) {
      throw new TransitionError("note_required", "Say what to change so the agent can redraft");
    }

    const now = new Date().toISOString();
    const next: QueueItem = { ...item, status: to, updatedAt: now };

    // Side effects of specific moves. Approval locks the exact version you saw.
    if (to === "approved") {
      next.approvedFingerprint = item.fingerprint;
      next.approvedAt = now;
    }
    if (from === "approved" && to === "pending") {
      next.approvedFingerprint = null;
      next.approvedAt = null;
    }
    if (to === "revising") next.editNote = trimmed;
    if (to === "rejected") next.rejectReason = trimmed;
    if (to === "posted") {
      next.postedAt = now;
      next.externalUrl = details.externalUrl ?? null;
    }
    // A note from the system is a problem report, and it belongs to the move
    // that made it. Any other move clears it, so an old "missed its time"
    // never shows on a fresh redraft.
    next.lastError = by === "system" ? trimmed : null;

    this.items.set(id, next);
    this.log.push({
      itemId: id, action: `${from}->${to}`, fromStatus: from, toStatus: to,
      fingerprint: item.fingerprint, actor: by, at: now, note: trimmed,
    });
    return structuredClone(next);
  }

  async audit(itemId: string): Promise<AuditEntry[]> {
    return this.log.filter((e) => e.itemId === itemId).map((e) => ({ ...e }));
  }
}
