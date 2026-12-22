-- Linh Photo and Tours — guest confirms proposal before booking (order-20261221-205127).
-- Run ONCE by Le in Supabase Dashboard -> SQL Editor. Idempotent: safe to re-run.
-- No secrets (no keys/JWT/tokens/email values anywhere in this file). No DNS/network changes.
--
-- What this does:
--   1) bookings.confirmed_at column (added if missing).
--   2) confirm_my_booking(uuid) RPC — SECURITY DEFINER; identity ONLY from the verified JWT;
--      the caller cannot change total/date/guests/status fields arbitrarily — the function
--      only sets status/confirmed_at/updated_at, and only pending -> confirmed. Anon cannot
--      execute it (revoked; granted to authenticated only).
--   3) email_log event_type CHECK rebuilt idempotently — this ALSO repairs referral_nominee /
--      referral_admin, which were never added when referrals shipped.

-- ---------------------------------------------------------------------------
-- 1. confirmed_at column
-- ---------------------------------------------------------------------------
alter table if exists public.bookings add column if not exists confirmed_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. confirm_my_booking() RPC (mirrors claim_my_trips style, order-20261221-192043)
-- ---------------------------------------------------------------------------
create or replace function public.confirm_my_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := nullif(lower(trim(coalesce(auth.jwt()->>'email', ''))), '');
  v_row   public.bookings%rowtype;
begin
  -- Identity ONLY from the verified JWT — no client-supplied id or email.
  if v_uid is null and v_email is null then
    return jsonb_build_object('error', 'not_authenticated', 'status', 'not_authenticated');
  end if;

  select * into v_row from public.bookings where id = p_booking_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- Ownership: linked auth user, OR verified JWT email matching guest_email (anon bookings).
  -- Non-owners get a bare 'forbidden' — no row details leaked.
  if v_row.guest_id = v_uid
     or (v_row.guest_email is not null and lower(trim(v_row.guest_email)) = v_email) then
    if v_row.status = 'confirmed' then
      return jsonb_build_object('status', 'already_confirmed'); -- idempotent: no side effects
    end if;
    if v_row.status <> 'pending' then
      return jsonb_build_object('status', 'not_pending');       -- paid/cancelled/completed
    end if;
    -- Atomic under races: status='pending' in the WHERE keeps pending -> confirmed one-shot.
    -- Only status/confirmed_at/updated_at are set — the caller cannot touch total/date/guests.
    update public.bookings
       set status = 'confirmed',
           confirmed_at = now(),
           updated_at = now()
     where id = p_booking_id
       and status = 'pending';
    return jsonb_build_object('status', 'confirmed', 'booking_id', p_booking_id);
  end if;

  return jsonb_build_object('status', 'forbidden');
end;
$$;

-- Revoke from public/anon, grant to authenticated only — anon cannot execute the RPC.
revoke all on function public.confirm_my_booking(uuid) from public, anon;
grant execute on function public.confirm_my_booking(uuid) to authenticated;

-- No broad guest UPDATE policy is added: SECURITY DEFINER checks ownership + status itself;
-- the existing bookings RLS policies are untouched.

-- ---------------------------------------------------------------------------
-- 3. email_log event_type CHECK — rebuilt idempotently
-- ---------------------------------------------------------------------------
-- The original CHECK (dashboard-email.sql) only allowed ('proposal_sent','new_quote_admin',
-- 'resend_proposal'); referral_nominee/referral_admin shipped without extending it. This block
-- drops EVERY existing CHECK constraint on event_type whose definition references event_type,
-- then adds the corrected named constraint — repairing the referral event types that were never
-- added, and allowing booking_confirmed_admin (order-20261221-205127).
do $$
declare
  v_cons record;
begin
  for v_cons in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where con.contype = 'c'
       and nsp.nspname = 'public'
       and rel.relname = 'email_log'
       and pg_get_constraintdef(con.oid) ilike '%event_type%'
  loop
    execute format('alter table public.email_log drop constraint %I', v_cons.conname);
  end loop;
end;
$$;

alter table public.email_log
  add constraint email_log_event_type_check
  check (event_type in ('proposal_sent','new_quote_admin','resend_proposal',
                        'referral_nominee','referral_admin','booking_confirmed_admin'));

-- ---------------------------------------------------------------------------
-- 4. NO bulk row changes
-- ---------------------------------------------------------------------------
-- Existing bookings are NOT touched. Abraham Lake's current row stays as Le/Admin sets it
-- manually. Only NEW proposals start pending. (No UPDATE on bookings happens in this file.)

-- ---------------------------------------------------------------------------
-- 5. Verification (run these AFTER applying; read-only; expected results noted)
-- ---------------------------------------------------------------------------
-- a) confirmed_at column present: expected 1 row (timestamptz).
--    select column_name, data_type from information_schema.columns
--     where table_schema = 'public' and table_name = 'bookings' and column_name = 'confirmed_at';
--
-- b) confirm_my_booking ACL = {authenticated} only (no public/anon entries):
--    select proname, p.proacl
--      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--     where n.nspname = 'public' and p.proname = 'confirm_my_booking';
--
-- c) email_log_event_type_check present and contains booking_confirmed_admin:
--    select conname, pg_get_constraintdef(oid) as def from pg_constraint
--     where conrelid = 'public.email_log'::regclass and contype = 'c'
--       and conname = 'email_log_event_type_check';
--    expected: def lists booking_confirmed_admin (and referral_nominee/referral_admin).
--
-- d) bookings status values UNCHANGED by this migration (informational only):
--    select status, count(*) from public.bookings group by status order by status;
--    expected: same counts as before this file ran — no bulk row changes happened.