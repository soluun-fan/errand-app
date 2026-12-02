-- Remind the customer before a finished task confirms itself (owner, 2026-12-02). Photos are
-- reassurance; the requester checks by chat or call, so auto-confirm should follow a real chance to
-- look. One push this many minutes before check_until (0 = off); deal_reminders keeps it to one.
alter table public.platform_rules
  add column check_remind_minutes integer not null default 60
  check (check_remind_minutes between 0 and 1440);
