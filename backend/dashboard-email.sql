-- ============================================================================
-- Linh Photo and Tours — Dashboard + proposal/notification email (Part A)
-- Additive, idempotent migration. Apply via Supabase Dashboard SQL Editor
-- (paste + Run) OR `supabase db push` / CLI. Safe to re-run.
--
-- DOES NOT: alter existing tables, existing RLS, Auth, SMTP, or any data row.
-- DOES NOT: contain any secret. RESEND_API_KEY / tokens live ONLY as Edge
-- Function environment secrets (set by Le in the Supabase/Resend dashboards),
-- never in this file, the repo, chat, or reports.
--
-- Adds: (1) public.email_log  (2) notification/reply-to email setting key in the
-- existing public.settings table. Dashboard reads existing tables (no fake stats).
-- ============================================================================

-- ============ 1. EMAIL LOG ============
create table if not exists public.email_log (
  id                  uuid primary key default gen_random_uuid(),
  event_type          text not null
                      check (event_type in ('proposal_sent','new_quote_admin','resend_proposal')),
  quote_request_id    uuid references public.quote_requests(id) on delete set null,
  booking_id          uuid references public.bookings(id) on delete set null,
  recipient           text,
  subject             text,
  status              text not null default 'failed'
                      check (status in ('sent','failed')),
  provider_message_id text,          -- Resend message id on success
  error               text,          -- sanitized error text; never a key/JWT/token
  created_at          timestamptz not null default now(),
  sent_at             timestamptz    -- set when status='sent'
);

create index if not exists email_log_booking_idx on public.email_log (booking_id);
create index if not exists email_log_quote_idx   on public.email_log (quote_request_id);
create index if not exists email_log_event_idx   on public.email_log (event_type, created_at desc);

-- Idempotency safety nets (event + entity where safe):
--   at most ONE proposal_sent per booking; ONE new_quote_admin per quote.
--   resend_proposal intentionally allows multiple attempts (no unique index).
create unique index if not exists email_log_one_proposal_per_booking
  on public.email_log (booking_id)
  where event_type = 'proposal_sent' and booking_id is not null;
create unique index if not exists email_log_one_quote_notice_per_quote
  on public.email_log (quote_request_id)
  where event_type = 'new_quote_admin' and quote_request_id is not null;

-- ============ 2. ROW LEVEL SECURITY — email_log ============
alter table public.email_log enable row level security;

-- Admin read only. Anon/guest CANNOT read. No anon/authenticated write policy;
-- only the Edge Function (service_role, bypasses RLS) inserts/updates.
drop policy if exists email_log_admin_select on public.email_log;
create policy email_log_admin_select on public.email_log
  for select using (public.is_admin());

-- Explicit grants (the broad "grant all on all tables" in schema.sql predates this
-- table, so it does not cover email_log). anon receives NOTHING.
grant select    on public.email_log to authenticated;   -- admin rows via RLS above
grant all       on public.email_log to service_role;    -- Edge Function inserts/updates
-- NOTE: do NOT grant insert/update/delete on email_log to anon or authenticated.

-- ============ 3. NOTIFICATION / REPLY-TO EMAIL SETTING ============
-- Reuses the EXISTING public.settings table (key/value jsonb; public read +
-- admin all already configured in schema.sql). The stored value is an operational
-- role address (e.g. noreply@linhphoto.ca) chosen by the admin — NOT a secret.
-- The Resend API key is never stored here. NOTE: this key is now UNUSED — the Edge Function
-- reads the notification/reply-to recipient ONLY from the NOTIFICATION_EMAIL / REPLY_TO_EMAIL
-- secrets (set by Le in the Supabase dashboard), never from public settings, so a personal
-- email stays out of public read. Seeded empty and left unused; safe to drop.
insert into public.settings (key, value)
values ('email_notification', '""'::jsonb)
on conflict (key) do nothing;

-- ============ 4. VERIFICATION (read-only; run after and inspect) ============
-- Expect 1 row (email_log table exists):
select 'email_log_table' as item, count(*)::int as present
  from pg_tables where schemaname = 'public' and tablename = 'email_log';

-- Expect 1 policy: email_log_admin_select / SELECT:
select policyname, cmd from pg_policies where tablename = 'email_log';

-- Expect the setting key present with empty value "":
select key, value from public.settings where key = 'email_notification';

-- Expect 0 rows initially (nothing sent yet):
select count(*)::int as email_log_rows from public.email_log;

-- Confirm anon cannot read email_log (should return 0 rows / permission denied under
-- anon key): SELECT count(*) FROM public.email_log;  -- run as anon if desired.