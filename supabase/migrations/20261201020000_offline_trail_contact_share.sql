-- Offline trail + sharing your own number (2026-12-01, owner: "build both").
--
--   * job_location_points.sent_late: positions the phone recorded while it had no data and sent
--     when it came back. No live dot during the gap, but the route history for disputes is whole.
--     record_job_trail() takes them, only for jobs this helper is sharing location on, only from the
--     moment sharing started ("On my way" or Start — never before), at most a day old, never in the
--     future, at most one point per 20 seconds.
--   * contact_shares: during a live job, either person may choose to show THEIR OWN phone number to
--     the other (so they can call by normal phone without data). Phone numbers otherwise stay hidden
--     (owner, 2026-11-18); nobody can reveal someone else's. Server-only; the app shows the number
--     only while the job is matched or in progress.
alter table public.job_location_points add column sent_late boolean not null default false;

create function public.record_job_trail(p_helper uuid, p_points jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  n integer := 0;
  j record;
  p record;
  v_from timestamptz;
begin
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) > 500 then
    raise exception 'invalid trail' using errcode = '22023';
  end if;
  for j in
    select l.deal_id, d.en_route_at,
      (select min(e.created_at) from public.timeline_events e where e.deal_id = d.id and e.code = 'started') as started_at
    from public.job_locations l
    join public.deals d on d.id = l.deal_id and d.helper_id = p_helper
      and (d.status = 'in_progress' or (d.status = 'matched' and d.en_route_at is not null))
    where l.helper_id = p_helper
  loop
    -- only from when sharing began for this job, and at most a day back
    v_from := greatest(coalesce(least(j.en_route_at, j.started_at), j.en_route_at, j.started_at), now() - interval '1 day');
    if v_from is null then continue; end if;
    for p in
      select x.lat, x.lng, x.at
      from jsonb_to_recordset(p_points) as x(lat double precision, lng double precision, at timestamptz)
      where x.lat between -90 and 90 and x.lng between -180 and 180
        and x.at >= v_from and x.at <= now() + interval '1 minute'
      order by x.at
    loop
      if not exists (select 1 from public.job_location_points q
                     where q.deal_id = j.deal_id and q.recorded_at between p.at - interval '20 seconds' and p.at + interval '20 seconds') then
        insert into public.job_location_points (deal_id, helper_id, lat, lng, recorded_at, sent_late)
        values (j.deal_id, p_helper, p.lat, p.lng, least(p.at, now()), true);
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.record_job_trail(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_job_trail(uuid, jsonb) to service_role;

create table public.contact_shares (
  deal_id uuid not null references public.deals (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  shared_at timestamptz not null default now(),
  primary key (deal_id, user_id)
);
alter table public.contact_shares enable row level security;
revoke all on public.contact_shares from public, anon, authenticated;
grant select, insert, delete on public.contact_shares to service_role;
