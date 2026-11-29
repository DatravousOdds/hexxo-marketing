-- Follow-up to 20261127120000_queue.sql, which is already applied.
--
-- The id counter behind queue_audit kept Supabase's default grants for the
-- public keys (anon, authenticated). Nothing reaches it through the API, but
-- the queue is meant to be closed to those keys entirely, so remove them.
--
-- Apply once in the SQL editor. Safe to re-run: revoking twice changes nothing.

begin;

revoke all on sequence public.queue_audit_id_seq from anon, authenticated;

commit;
