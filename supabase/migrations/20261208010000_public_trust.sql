-- 2026-12-08 live audit, H1–H4: what customers see must be real, checked people.
--
-- H1/H2 · profiles.demo: a seed or test account. It keeps working (Ops and the owner still test
-- with it), but it never appears in the helper directory, reviews, the landing board or the public
-- totals. Ops sets it on /ops/helpers; the seed script sets it on everyone it creates.
alter table public.profiles
  add column if not exists demo boolean not null default false;
comment on column public.profiles.demo is
  'Seed or test account: hidden from every public surface (directory, reviews, landing, totals). 2026-12-08.';

-- The seed script's accounts (scripts/seed.ts, phones 97688000xxx) are demo wherever they exist.
-- Marking only: nothing is deleted here (see scripts/cleanup-demo-data.sql for that, run by hand).
update public.profiles p
   set demo = true
  from auth.users u
 where u.id = p.id
   and u.phone in ('97688000001', '97688000002', '97688000011', '97688000012', '97688000013', '97688000099');

-- Public totals leave out anything a demo account took part in.
create or replace function public.public_stats()
returns table (done bigint, helpers bigint, reviews bigint, avg_stars numeric)
language sql
stable
security definer
set search_path = public
as $$
  with demo as (select id from public.profiles where demo)
  select
    (select count(*) from public.deals d
      where d.type = 'errand' and d.status = 'released' and d.title not ilike '[verify]%'
        and d.customer_id not in (select id from demo)
        and (d.helper_id is null or d.helper_id not in (select id from demo))),
    (select count(*) from public.profiles p
      where p.role = 'helper' and p.helper_status = 'approved' and not p.demo and p.kyc_level >= 3
        and (p.suspended_until is null or p.suspended_until <= now())),
    count(r.id),
    round(avg(r.stars)::numeric, 1)
  from public.ratings r
  join public.deals d on d.id = r.deal_id
  -- the customer's review of the helper (not the helper's review of the customer)
  where r.to_user_id = d.helper_id and r.from_user_id = d.customer_id
    and d.title not ilike '[verify]%'
    and d.customer_id not in (select id from demo)
    and d.helper_id not in (select id from demo);
$$;
revoke all on function public.public_stats() from public, anon, authenticated;
grant execute on function public.public_stats() to service_role;

-- H4 · the automatic photo checks (flags, and the fingerprints and AI verdicts behind them) are
-- for Ops only. Participants still read their task's proof rows, minus those columns. The app
-- reads proofs with the service role; this closes the direct REST path.
revoke select on public.proofs from authenticated;
grant select (
  id, deal_id, kind, file_path, amount, lat, lng, taken_at, uploaded_by, created_at,
  mime, bytes, note, removed_at, removed_by
) on public.proofs to authenticated;
