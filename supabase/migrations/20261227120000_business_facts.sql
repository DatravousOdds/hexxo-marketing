-- What the writers know about the business: standing facts, and promotions with a last day.
-- They read this list each time they write, so a change here reaches the next draft with no deploy.
--
-- Same lock as the queue tables: RLS on with no policies, only the server's role gets in, no deletes.
-- To retire a fact, give it a last_day that has passed.
--
-- Apply once in the SQL editor, BEFORE deploying the code that reads it: without this table the
-- writers stop and say so. It's one transaction: running it a second time fails at `create table`
-- and changes nothing.

begin;

create table public.business_facts (
  id         bigint generated always as identity primary key, -- also the order the writers read them in
  fact       text        not null check (btrim(fact) <> ''),
  last_day   date, -- the last day it's true, in the business's timezone; null means it has no end
  created_at timestamptz not null default now()
);

alter table public.business_facts enable row level security;
revoke all on table public.business_facts from anon, authenticated;
revoke all on sequence public.business_facts_id_seq from anon, authenticated;
grant select, insert, update on table public.business_facts to service_role;

-- Moved here from socialBrief.md. Using this for another business? Replace these rows with yours.
insert into public.business_facts (fact, last_day) values
  ('Hexxo (hexxo.store) is a resale marketplace for sneakers and streetwear, based in Dallas–Fort Worth.', null),
  ('Live today: buying, selling, and QuickCheck, an authenticity check that takes about 1 to 5 minutes.', null),
  ('The one seller offer is the 2027 Founding Seller Promo: anyone who posts at least one listing by December 31, 2026 pays 0% seller fees on their first $10K in 2027 sales. That waives the usual 7% seller fee, so it''s up to $700 they keep. Payment processing fees still apply. Sellers already on Hexxo qualify with one live listing by December 31. Whenever you mention the 0%, say it covers the first $10K in 2027 sales. It is not all of 2027 and not every sale.', '2026-12-31');

commit;
