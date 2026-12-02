-- Cancel fee only once the helper is on the way (owner, 2026-12-02: "yes on cancel fee").
-- The terms always said the customer pays the helper's trip "once the helper is on the way", but the
-- engine charged it from payment. New tasks snapshot this many minutes into details.rules: the fee
-- applies only after the helper tapped "on my way" and has been on the way that long (so tapping it
-- right after payment doesn't lock the fee in). Tasks posted before keep the old rule.
alter table public.platform_rules
  add column cancel_fee_en_route_minutes integer not null default 5
  check (cancel_fee_en_route_minutes between 0 and 60);
