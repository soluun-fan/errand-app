-- Find and hide seed / test data on a live database (2026-12-08 audit H1–H3).
--
-- Run by hand in the Supabase SQL editor, AFTER migration 20261208010000_public_trust.sql.
-- Nothing here deletes anything. Hiding (profiles.demo) is enough for customers never to see
-- these people or their tasks, and it keeps the money history (ledger, timeline) intact.
-- Every step can be undone with `update public.profiles set demo = false where id = …`,
-- or on /ops/helpers ("Нуусан ✓ (харуулах)").

-- 1 · LOOK FIRST. Accounts that look like seed or test data. Read the list before step 2.
select p.id, p.name, p.role, p.helper_status, p.kyc_level, p.test_helper, p.demo,
       p.completed_count, p.created_at,
       case
         when u.phone like '97688000%'                      then 'seed script phone'
         when p.name ~* '^(fff+|hi|test.*|asdf.*|zdr+|qwe.*|aaa+|x+)$' then 'test-looking name'
         when p.role = 'helper' and p.helper_status = 'approved' and p.kyc_level < 3
                                                             then 'approved helper, ID never checked'
       end as why
  from public.profiles p
  join auth.users u on u.id = p.id
 where u.phone like '97688000%'
    or p.name ~* '^(fff+|hi|test.*|asdf.*|zdr+|qwe.*|aaa+|x+)$'
    or (p.role = 'helper' and p.helper_status = 'approved' and p.kyc_level < 3)
 order by why, p.created_at;

-- Tasks with test-looking titles, and whose they are (for context; they are hidden once their
-- customer is marked demo).
select d.id, d.title, d.status, d.created_at, c.name as customer, h.name as helper
  from public.deals d
  join public.profiles c on c.id = d.customer_id
  left join public.profiles h on h.id = d.helper_id
 where d.title ~* '^(asdf|zdr|test|qwe|fff|aaa)' or length(trim(d.title)) <= 3
 order by d.created_at desc;

-- 2 · HIDE. Put the ids you checked in step 1 between the brackets, then run.
-- update public.profiles set demo = true
--  where id in (
--    '00000000-0000-0000-0000-000000000000'
--  );

-- 3 · Approved helpers whose ID was never checked are now out of the directory and can't be
-- picked by name, but they can still be offered jobs nearby. To stop them working altogether,
-- use "Туслагч эрхийг хаах" on /ops/helpers for each one: it keeps the record honest and refuses
-- while they have a job in progress.
