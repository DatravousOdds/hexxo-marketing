import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { AGENTS, KINDS, CHANNELS, STATUSES, ACTORS, TRANSITIONS } from "@hexxo/shared";

// The database keeps its own copies of the shared lists and the move rules.
// These tests fail the moment a copy drifts, instead of the database
// refusing a legal move (or allowing an illegal one) in production.
const dir = new URL("../../../supabase/migrations/", import.meta.url);
const sql = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => readFileSync(new URL(f, dir), "utf8"))
  .join("\n");

const enumValues = (name: string) => {
  const list = sql.match(new RegExp(`create type public\\.${name} as enum \\(([^)]*)\\)`))?.[1] ?? "";
  return [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
};

test("database lists match the shared lists", () => {
  assert.deepEqual(enumValues("queue_agent"), [...AGENTS]);
  assert.deepEqual(enumValues("queue_kind"), [...KINDS]);
  assert.deepEqual(enumValues("queue_channel"), [...CHANNELS]);
  assert.deepEqual(enumValues("queue_status"), [...STATUSES]);
  assert.deepEqual(enumValues("queue_actor"), [...ACTORS]);
});

test("database moves match TRANSITIONS", () => {
  const block = sql.match(/insert into public\.queue_moves[^;]*;/)?.[0] ?? "";
  const inSql = [...block.matchAll(/\('(\w+)', '(\w+)', '(\w+)'\)/g)]
    .map((m) => `${m[1]} -> ${m[2]} by ${m[3]}`)
    .sort();
  const inApp = Object.entries(TRANSITIONS)
    .flatMap(([from, moves]) => moves.map((t) => `${from} -> ${t.to} by ${t.by}`))
    .sort();
  assert.deepEqual(inSql, inApp);
});

test("every queue table has RLS on and no grants for the public keys", () => {
  for (const table of ["queue_moves", "queue_items", "queue_audit"]) {
    assert.match(sql, new RegExp(`create table public\\.${table} `));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security;`));
  }
  assert.match(sql, /revoke all on table public\.queue_moves, public\.queue_items, public\.queue_audit from anon, authenticated;/);
});

test("the connections table, which holds access tokens, is locked like the queue: server only, no deletes", () => {
  assert.match(sql, /create table public\.queue_connections \(/);
  assert.match(sql, /alter table public\.queue_connections enable row level security;/);
  assert.match(sql, /revoke all on table public\.queue_connections from anon, authenticated;/);
  assert.match(sql, /grant select, insert, update on table public\.queue_connections to service_role;/);
});

test("the facts table is locked the same way: server only, no deletes", () => {
  assert.match(sql, /alter table public\.business_facts enable row level security;/);
  assert.match(sql, /revoke all on table public\.business_facts from anon, authenticated;/);
  assert.match(sql, /revoke all on sequence public\.business_facts_id_seq from anon, authenticated;/);
  assert.match(sql, /grant select, insert, update on table public\.business_facts to service_role;/);
});

test("the history table's id counter is closed to the public keys too", () => {
  assert.match(sql, /revoke all on sequence public\.queue_audit_id_seq from anon, authenticated;/);
});

test("the server's role can read and write the queue, but delete nothing", () => {
  assert.match(sql, /grant select, insert, update on table public\.queue_items to service_role;/);
  assert.match(sql, /grant select on table public\.queue_moves to service_role;/);
  assert.match(sql, /grant select, insert on table public\.queue_audit to service_role;/);
  assert.doesNotMatch(sql, /^grant[^;]*\bdelete\b/im); // statements only, not comments
  assert.doesNotMatch(sql, /^grant[^;]*to (anon|authenticated)/im);
});
