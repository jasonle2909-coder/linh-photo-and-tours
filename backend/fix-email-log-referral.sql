-- order-20261221-181629 (+ amendment 181827): referral email idempotency + recipient count.
-- Run ONCE in Supabase Dashboard -> SQL Editor (Le step). Safe to re-run (if not exists).
-- email_log.referral_id  -> idempotency key for referral_nominee / referral_admin log rows.
-- email_log.recipient_count -> how many admin recipients a notice went to (list itself stays server-side).
alter table if exists public.email_log add column if not exists referral_id uuid;
alter table if exists public.email_log add column if not exists recipient_count integer;
create index if not exists email_log_referral_idx on public.email_log (referral_id);