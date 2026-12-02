-- Disputes can end in a split (owner, 2026-12-02: "yes on disputes"). The terms promise partial
-- refunds, but Ops could only pay the helper everything or refund everything.
-- * dispute_outcome 'split': part of the helper's fee goes back to the customer (disputes.refund_amount);
--   the rest, and the items they bought, go to the helper; our service fee is kept.
-- * The helper answers a dispute (disputes.reply) and has platform_rules.dispute_reply_hours (12) to do
--   so before Ops may refund or split; paying the helper needs no wait. Snapshotted per task.
-- * proof_kind 'evidence': photos either side adds while a task is disputed.
alter type public.dispute_outcome add value if not exists 'split';
alter type public.proof_kind add value if not exists 'evidence';

alter table public.disputes
  add column refund_amount bigint check (refund_amount is null or refund_amount >= 0),
  add column reply text check (reply is null or char_length(reply) <= 1000),
  add column reply_at timestamptz;

alter table public.platform_rules
  add column dispute_reply_hours integer not null default 12 check (dispute_reply_hours between 0 and 72);

-- apply_transition v12 = v11 + the dispute's refund_amount (split) and the helper's reply
create or replace function public.apply_transition(
  p_deal_id uuid,
  p_expected_version integer,
  p_deal jsonb,
  p_new_offers jsonb default '[]',
  p_removed_offers jsonb default '[]',
  p_dispute jsonb default null,
  p_events jsonb default '[]',
  p_ledger jsonb default '[]',
  p_suspend jsonb default '[]'
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  r public.deals := jsonb_populate_record(null::public.deals, p_deal);
  v_version integer;
  v_held bigint;
  v_ledger_hold bigint;
  v_pen record;
  v_n integer;
  v_days integer;
  v_rules public.platform_rules;
begin
  update public.deals d set
    version           = d.version + 1,
    status            = r.status,
    held_amount       = r.held_amount,
    payment_ref       = r.payment_ref,
    check_until       = r.check_until,
    helper_id         = r.helper_id,
    match_by          = r.match_by,
    receipt_amount    = r.receipt_amount,
    item_budget       = r.item_budget,
    fee               = r.fee,
    pay_by            = r.pay_by,
    top_up            = r.top_up,
    handover_proof_at = r.handover_proof_at,
    buyer_id          = r.buyer_id,
    handed_over_at    = r.handed_over_at,
    posted_fee        = r.posted_fee,
    price_change      = r.price_change,
    invite_until      = case when d.invited_helper_id is null then null else r.invite_until end,
    invite_open_after = coalesce(r.invite_open_after, d.invite_open_after),
    provider_refs     = coalesce(r.provider_refs, d.provider_refs),
    payee_org_id      = r.payee_org_id,
    assigned_at       = r.assigned_at,
    en_route_at       = r.en_route_at,
    arrive_extend_minutes = coalesce(r.arrive_extend_minutes, 0),
    absent_at         = r.absent_at,
    arrive_minutes    = r.arrive_minutes,
    arrive_from       = r.arrive_from,
    customer_delay_minutes = coalesce(r.customer_delay_minutes, 0),
    -- an agreed change of the job's length lives in details.minutes (details were fixed at posting until now)
    details           = coalesce(r.details, d.details)
  where d.id = p_deal_id and d.version = p_expected_version
  returning d.version, d.held_amount into v_version, v_held;

  if not found then
    raise exception 'deal % changed since version % (or does not exist)', p_deal_id, p_expected_version
      using errcode = 'PT409';
  end if;

  delete from public.offers o
  where o.deal_id = p_deal_id
    and o.helper_id in (select x::uuid from jsonb_array_elements_text(p_removed_offers) as x);

  insert into public.offers (deal_id, helper_id, org_id, note, price, proposed_by, created_at)
  select p_deal_id, o.helper_id, o.org_id, coalesce(o.note, ''), o.price, coalesce(o.proposed_by, 'helper'), coalesce(o.created_at, now())
  from jsonb_to_recordset(p_new_offers) as o(helper_id uuid, org_id uuid, note text, price bigint, proposed_by text, created_at timestamptz);

  if p_dispute is not null and jsonb_typeof(p_dispute) = 'object' then
    insert into public.disputes (deal_id, opened_by, reason, note, outcome, decided_by, decided_at, created_at,
                                 refund_amount, reply, reply_at)
    select p_deal_id, x.opened_by, x.reason, coalesce(x.note, ''), x.outcome, x.decided_by, x.decided_at, coalesce(x.created_at, now()),
           x.refund_amount, x.reply, x.reply_at
    from jsonb_to_record(p_dispute) as x(
      opened_by uuid, reason text, note text, outcome public.dispute_outcome,
      decided_by uuid, decided_at timestamptz, created_at timestamptz,
      refund_amount bigint, reply text, reply_at timestamptz
    )
    on conflict (deal_id) do update set
      outcome = excluded.outcome, decided_by = excluded.decided_by, decided_at = excluded.decided_at,
      refund_amount = excluded.refund_amount, reply = excluded.reply, reply_at = excluded.reply_at;
  end if;

  insert into public.timeline_events (deal_id, code, data, created_at)
  select p_deal_id, e.code, coalesce(e.data, '{}'::jsonb), coalesce(e.created_at, now())
  from jsonb_to_recordset(p_events) as e(code text, data jsonb, created_at timestamptz);

  insert into public.ledger_entries (deal_id, kind, amount, from_account, to_account, provider_ref, created_at)
  select p_deal_id, l.kind, l.amount, l.from_account, l.to_account, l.provider_ref, coalesce(l.created_at, now())
  from jsonb_to_recordset(p_ledger) as l(
    kind public.ledger_kind, amount bigint, from_account text, to_account text, provider_ref text, created_at timestamptz
  );

  -- a chosen helper backed out late: escalating pause over 30 days (1st 1 day, 2nd 3, then 7)
  for v_pen in
    select s.user_id, coalesce(s.at, now()) as at from jsonb_to_recordset(p_suspend) as s(user_id uuid, at timestamptz)
  loop
    select count(*) + 1 into v_n from public.helper_penalties h
    where h.helper_id = v_pen.user_id and h.created_at > v_pen.at - interval '30 days';
    -- pause lengths are Ops settings (platform_rules); care work (children, elders) is serious from the first time
    select * into v_rules from public.platform_rules where id;
    v_days := case
      when coalesce((select cs.trust from public.category_settings cs join public.deals dd on dd.category = cs.category where dd.id = p_deal_id), 'open') = 'care' then coalesce(v_rules.care_pause_days, 7)
      when v_n <= 1 then coalesce(v_rules.pause_days_first, 1)
      when v_n = 2 then coalesce(v_rules.pause_days_second, 3)
      else coalesce(v_rules.pause_days_more, 7) end;
    insert into public.helper_penalties (helper_id, deal_id, pause_days, nth_in_30d, created_at)
    values (v_pen.user_id, p_deal_id, v_days, v_n, v_pen.at);
    update public.profiles p set suspended_until = greatest(p.suspended_until, v_pen.at + make_interval(days => v_days))
    where p.id = v_pen.user_id;
  end loop;

  v_ledger_hold := public.account_balance('hold', p_deal_id);
  if v_ledger_hold <> v_held then
    raise exception 'ledger hold % does not match held_amount % for deal %', v_ledger_hold, v_held, p_deal_id;
  end if;

  return v_version;
end;
$$;
revoke execute on function public.apply_transition(uuid, integer, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function public.apply_transition(uuid, integer, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;
