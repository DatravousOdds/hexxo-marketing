-- The approval queue for Hexxo's marketing agents.
--
-- Only the server reads or writes these tables, using the service_role key.
-- RLS is on with no policies, and anon/authenticated lose their table grants,
-- so the public keys can't read or change anything here.
--
-- Names start with queue_ so they can't collide with the store app's tables
-- if the two ever share a Supabase project.
--
-- Apply once, in the SQL editor or with `supabase db push`. It's one
-- transaction: if any line fails, nothing is created. Running it a second
-- time fails at the first `create type` and changes nothing.

begin;

-- These copy the lists in packages/shared/src/enums.ts.
-- apps/server/test/migration.test.ts fails if the two drift apart.
create type public.queue_agent as enum ('lead', 'social', 'video', 'email', 'seo_geo', 'community', 'ads');
create type public.queue_kind as enum ('post', 'clip', 'email', 'outreach', 'reddit_reply', 'page', 'ad_proposal');
create type public.queue_channel as enum ('instagram', 'tiktok', 'linkedin', 'x', 'threads', 'reddit', 'email', 'gmail', 'site');
create type public.queue_status as enum ('pending', 'revising', 'approved', 'publishing', 'posted', 'failed', 'handed_off', 'rejected', 'expired');
create type public.queue_actor as enum ('owner', 'agent', 'system');

-- Every allowed status move and who may make it. A copy of TRANSITIONS in
-- packages/shared/src/transitions.ts, checked by the same test.
create table public.queue_moves (
  from_status public.queue_status not null,
  to_status   public.queue_status not null,
  by_actor    public.queue_actor  not null,
  primary key (from_status, to_status, by_actor)
);

insert into public.queue_moves (from_status, to_status, by_actor) values
  ('pending', 'approved', 'owner'),
  ('pending', 'revising', 'owner'),
  ('pending', 'rejected', 'owner'),
  ('pending', 'expired', 'system'),
  ('revising', 'pending', 'agent'),
  ('revising', 'expired', 'system'),
  ('approved', 'publishing', 'system'),
  ('approved', 'handed_off', 'system'),
  ('approved', 'pending', 'owner'),
  ('approved', 'pending', 'system'),
  ('publishing', 'posted', 'system'),
  ('publishing', 'failed', 'system'),
  ('publishing', 'handed_off', 'system'),
  ('failed', 'approved', 'owner'),
  ('failed', 'pending', 'owner'),
  ('handed_off', 'posted', 'owner'),
  ('handed_off', 'expired', 'owner');

create table public.queue_items (
  id                   uuid primary key default gen_random_uuid(),
  week_of              date not null,
  agent                public.queue_agent not null,
  kind                 public.queue_kind not null,
  channel              public.queue_channel not null,
  status               public.queue_status not null default 'pending',
  scheduled_for        timestamptz not null,
  content              jsonb not null,
  media                jsonb not null default '[]',
  fingerprint          text not null,
  approved_fingerprint text,
  approved_at          timestamptz,
  revision             integer not null default 1,
  edit_note            text,
  reject_reason        text,
  external_url         text,
  posted_at            timestamptz,
  last_error           text,
  -- Who is making this status move, and their note. The server sends these
  -- with every move. The trigger records them in history, then clears them,
  -- so a move that forgets to say who made it is refused, never credited
  -- to whoever made the move before it.
  status_by            public.queue_actor,
  status_note          text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  -- `is not distinct from` so content with no kind at all is refused too.
  constraint queue_items_kind_matches check ((content ->> 'kind') is not distinct from kind::text),
  constraint queue_items_media_is_list check (jsonb_typeof(media) = 'array'),
  constraint queue_items_revision_positive check (revision >= 1),
  -- An approved or sending post must record which version you approved.
  constraint queue_items_approval_recorded check (
    status not in ('approved', 'publishing') or approved_fingerprint is not null
  )
);

-- The timer asks "approved (or sending) and due by now", the dashboard asks "this week, by time".
create index queue_items_status_slot_idx on public.queue_items (status, scheduled_for);
create index queue_items_week_slot_idx on public.queue_items (week_of, scheduled_for);

create table public.queue_audit (
  id          bigint generated always as identity primary key,
  item_id     uuid not null references public.queue_items (id),
  action      text not null,
  from_status public.queue_status not null,
  to_status   public.queue_status not null,
  fingerprint text not null,
  actor       public.queue_actor not null,
  at          timestamptz not null default now(),
  note        text
);

create index queue_audit_item_idx on public.queue_audit (item_id, at);

-- The database's own copy of the rules, so even a server bug can't make an
-- illegal move. It also writes the history row in the same statement as the
-- move, so history can't miss a move or record one that didn't happen.
create function public.queue_items_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.approved_fingerprint is not null then
      raise exception 'A new queue item must start as pending and unapproved'
        using errcode = 'check_violation';
    end if;
    new.status_by := null;
    new.status_note := null;
    return new;
  end if;

  -- The database owns this clock. The timer's "stuck on sending" check reads
  -- it, so a server that forgot to set it can't make a post look stuck.
  new.updated_at := now();

  if new.status is distinct from old.status then
    if new.status_by is null then
      raise exception 'A status move must say who made it (status_by)'
        using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.queue_moves m
      where m.from_status = old.status
        and m.to_status = new.status
        and m.by_actor = new.status_by
    ) then
      raise exception '% can''t move a queue item from % to %', new.status_by, old.status, new.status
        using errcode = 'check_violation';
    end if;

    insert into public.queue_audit (item_id, action, from_status, to_status, fingerprint, actor, at, note)
    values (
      new.id, old.status::text || '->' || new.status::text, old.status, new.status,
      old.fingerprint, new.status_by, new.updated_at, new.status_note
    );
  end if;

  new.status_by := null;
  new.status_note := null;
  return new;
end;
$$;

create trigger queue_items_guard
  before insert or update on public.queue_items
  for each row execute function public.queue_items_guard();

alter table public.queue_moves enable row level security;
alter table public.queue_items enable row level security;
alter table public.queue_audit enable row level security;

revoke all on table public.queue_moves, public.queue_items, public.queue_audit from anon, authenticated;
revoke execute on function public.queue_items_guard() from public, anon, authenticated;

commit;
