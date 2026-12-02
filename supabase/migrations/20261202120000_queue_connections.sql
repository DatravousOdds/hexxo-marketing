-- Posting access for the networks the app posts to by itself, starting with Threads.
--
-- Each row holds a network's access token, so only the server's role may touch it:
-- RLS on with no policies, and nothing for the public keys. No delete grant, like the
-- queue tables: connecting again overwrites the row.
--
-- Apply once in the SQL editor. It's one transaction: running it a second time
-- fails at `create table` and changes nothing.

begin;

create table public.queue_connections (
  channel      public.queue_channel primary key,
  account_id   text        not null, -- the network's id for your account
  access_token text        not null,
  expires_at   timestamptz not null,
  updated_at   timestamptz not null default now()
);

alter table public.queue_connections enable row level security;
revoke all on table public.queue_connections from anon, authenticated;
grant select, insert, update on table public.queue_connections to service_role;

commit;
