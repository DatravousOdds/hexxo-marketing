-- Follow-up to 20261127120000_queue.sql: give the server's role the access it needs.
--
-- This project doesn't grant new tables to service_role automatically, so
-- the server got "permission denied for table queue_items". Grant only what
-- the app uses: no deletes anywhere, and no grants to anon or authenticated.
--   queue_items  read, add drafts, change status
--   queue_moves  read (the trigger checks each move against it)
--   queue_audit  read history; insert (the trigger writes history as the server's role)
--
-- Apply once in the SQL editor. Safe to re-run: granting twice changes nothing.

begin;

grant usage on schema public to service_role;
grant select, insert, update on table public.queue_items to service_role;
grant select on table public.queue_moves to service_role;
grant select, insert on table public.queue_audit to service_role;

commit;
