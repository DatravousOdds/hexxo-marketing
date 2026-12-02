import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Channel } from "@hexxo/shared";
import { SUPABASE_TIMEOUT_MS, timeLimitedFetch } from "./timeLimitedFetch.js";

/** The app's access to post on one of your accounts, from that network's own Allow screen. Never your password. */
export type Connection = { channel: Channel; accountId: string; accessToken: string; expiresAt: string };

/** Where connections are kept. Only the server touches them: an access token can post as you. */
export interface ConnectionStore {
  get(channel: Channel): Promise<Connection | null>;
  /** Adds the connection, or replaces the one already there for that network. */
  save(connection: Connection): Promise<void>;
}

/** For tests, and for running without Supabase. */
export class MemoryConnectionStore implements ConnectionStore {
  private rows = new Map<Channel, Connection>();
  async get(channel: Channel) { return this.rows.get(channel) ?? null; }
  async save(connection: Connection) { this.rows.set(connection.channel, { ...connection }); }
}

/** Connections in Supabase's queue_connections table, with the server's service_role key. */
export class SupabaseConnectionStore implements ConnectionStore {
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.db = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: timeLimitedFetch(SUPABASE_TIMEOUT_MS) },
    });
  }

  async get(channel: Channel): Promise<Connection | null> {
    const { data, error } = await this.db.from("queue_connections").select("*").eq("channel", channel).maybeSingle();
    if (error) throw new Error(`Supabase: ${error.message}`);
    return data && { channel: data.channel, accountId: data.account_id, accessToken: data.access_token, expiresAt: data.expires_at };
  }

  async save(c: Connection): Promise<void> {
    const { error } = await this.db.from("queue_connections").upsert({
      channel: c.channel, account_id: c.accountId, access_token: c.accessToken, expires_at: c.expiresAt,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(`Supabase: ${error.message}`);
  }
}
