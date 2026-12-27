import type { Actor, Kind, QueueItem, Status } from "@hexxo/shared";
import {
  TransitionError, type AuditEntry, type Fact, type QueueStore, type TransitionDetails,
} from "./queueStore.js";
import { applyTransition, newItem } from "./itemRules.js";

/** Development store: data lives in this process and resets on restart. */
export class MemoryQueueStore implements QueueStore {
  private items = new Map<string, QueueItem>();
  private log: AuditEntry[] = [];

  constructor(private savedFacts: Fact[] = [{ fact: "A resale marketplace for sneakers.", lastDay: null }]) {}

  async addDraft(input: unknown): Promise<QueueItem> {
    const item = await newItem(input);
    this.items.set(item.id, item);
    return structuredClone(item);
  }

  async list(filter: { weekOf?: string; status?: Status; kind?: Kind; dueBy?: Date } = {}): Promise<QueueItem[]> {
    return [...this.items.values()]
      .filter((i) => !filter.weekOf || i.weekOf === filter.weekOf)
      .filter((i) => !filter.status || i.status === filter.status)
      .filter((i) => !filter.kind || i.kind === filter.kind)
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

    const now = new Date().toISOString();
    const next = applyTransition(item, to, by, details, now);
    this.items.set(id, next);
    this.log.push({
      itemId: id, action: `${item.status}->${to}`, fromStatus: item.status, toStatus: to,
      fingerprint: item.fingerprint, actor: by, at: now, note: details.note?.trim() || null,
    });
    return structuredClone(next);
  }

  async audit(itemId: string): Promise<AuditEntry[]> {
    return this.log.filter((e) => e.itemId === itemId).map((e) => ({ ...e }));
  }

  async facts(): Promise<Fact[]> {
    return structuredClone(this.savedFacts);
  }
}
