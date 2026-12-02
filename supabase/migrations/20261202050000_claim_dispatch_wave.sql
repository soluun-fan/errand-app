-- One writer per dispatch wave (2026-12-02, research doc §5). runDispatch() runs from posting, from the
-- customer's "searching" screen and from the cron tick; two runs could both decide a wave was due,
-- both write dispatch_state blindly and both push the same helpers. Now a run claims the next wave
-- with a compare-and-set on the wave it read: only the winner inserts offers and notifies.
create or replace function public.claim_dispatch_wave(
  p_deal_id uuid,
  p_expected_wave integer,  -- the wave this run read; -1 when there was no row yet
  p_next_wave integer,
  p_started_at timestamptz,
  p_added integer           -- helpers this wave notifies
)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_next_wave <= p_expected_wave or p_added < 0 then
    raise exception 'bad wave claim % -> % (+%)', p_expected_wave, p_next_wave, p_added using errcode = '22023';
  end if;
  if p_expected_wave < 0 then
    insert into public.dispatch_state (deal_id, wave, wave_started_at, notified)
    values (p_deal_id, p_next_wave, p_started_at, p_added)
    on conflict (deal_id) do nothing;
    return found;
  end if;
  update public.dispatch_state s
     set wave = p_next_wave, wave_started_at = p_started_at, notified = s.notified + p_added
   where s.deal_id = p_deal_id and s.wave = p_expected_wave;
  return found;
end;
$$;
revoke execute on function public.claim_dispatch_wave(uuid, integer, integer, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_dispatch_wave(uuid, integer, integer, timestamptz, integer) to service_role;
