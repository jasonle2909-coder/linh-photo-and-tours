-- Linh Photo and Tours — My Trips claim (order-20261221-192043).
-- Idempotent: safe to re-run. Fixes "guest booked anonymously, then logged in with the
-- same email sees 'No trips or requests yet'".
--
-- Two layers:
--   1) claim_my_trips() — SECURITY DEFINER RPC that links existing anonymous rows
--      (quote_requests.created_by IS NULL / bookings.guest_id IS NULL) to the logged-in
--      user when their email matches lower(trim(auth.jwt()->>'email')). No client-supplied
--      email or id; executes only for authenticated; returns claimed counts.
--   2) RLS defense-in-depth — the authenticated SELECT policies now also match the
--      verified JWT email (trimmed/lowercased), so the guest can see their own rows even
--      before a claim runs. Admin policies unchanged; anon still cannot SELECT.

-- ---------------------------------------------------------------------------
-- 1. claim_my_trips() RPC
-- ---------------------------------------------------------------------------
create or replace function public.claim_my_trips()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := nullif(lower(trim(coalesce(auth.jwt()->>'email', ''))), '');
  q_count integer;
  b_count integer;
begin
  if v_uid is null or v_email is null then
    return jsonb_build_object('quotes_claimed', 0, 'bookings_claimed', 0,
                              'error', 'not_authenticated');
  end if;

  -- Link anonymous quote requests to this user (email match, trimmed/lowercased).
  update public.quote_requests
     set created_by = v_uid,
         updated_at = now()
   where created_by is null
     and nullif(lower(trim(coalesce(email, ''))), '') = v_email;
  get diagnostics q_count = row_count;

  -- Link anonymous bookings to this user (guest_email match, trimmed/lowercased).
  -- guest_id references profiles(id); every auth user has a profiles row
  -- (handle_new_user trigger), so the FK holds for authenticated callers.
  update public.bookings
     set guest_id = v_uid,
         updated_at = now()
   where guest_id is null
     and nullif(lower(trim(coalesce(guest_email, ''))), '') = v_email;
  get diagnostics b_count = row_count;

  return jsonb_build_object('quotes_claimed', q_count, 'bookings_claimed', b_count);
end;
$$;

-- No client-supplied email/id: the function takes no arguments and derives identity
-- only from the verified JWT. Revoke from public/anon, grant to authenticated only.
revoke all on function public.claim_my_trips() from public, anon;
grant execute on function public.claim_my_trips() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. RLS defense-in-depth (authenticated SELECT by uid OR verified JWT email)
-- ---------------------------------------------------------------------------

-- quote_requests: was "created_by = auth.uid() or is_admin()" (all roles).
drop policy if exists quote_select_own on public.quote_requests;
create policy quote_select_own on public.quote_requests
  for select
  to authenticated
  using (
    created_by = auth.uid()
    or public.is_admin()
    or (nullif(lower(trim(coalesce(email, ''))), '')
        = nullif(lower(trim(coalesce(auth.jwt()->>'email', ''))), ''))
  );

-- bookings: was "guest_id = auth.uid() or is_admin()" (all roles).
drop policy if exists bookings_select_own on public.bookings;
create policy bookings_select_own on public.bookings
  for select
  to authenticated
  using (
    guest_id = auth.uid()
    or public.is_admin()
    or (nullif(lower(trim(coalesce(guest_email, ''))), '')
        = nullif(lower(trim(coalesce(auth.jwt()->>'email', ''))), ''))
  );

-- anon: no SELECT policy applies to the anon role (policies are `to authenticated`),
-- and quote_insert_any (INSERT only) is untouched — anonymous guests can still submit
-- Book Now. Admin policies (quote_admin_all / bookings_admin_all) are unchanged.

-- ---------------------------------------------------------------------------
-- 3. Grants (confirm table grants still present)
-- ---------------------------------------------------------------------------
grant select, insert, update on public.quote_requests to authenticated;
grant select on public.bookings to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Verification (run these AFTER applying; expected results noted)
-- ---------------------------------------------------------------------------
-- a) SELECT policies are role-restricted to authenticated:
--    expected: quote_select_own + bookings_select_own with roles {authenticated};
--    quote_admin_all + bookings_admin_all unchanged; no anon SELECT policy.
--    select tablename, policyname, cmd, roles
--      from pg_policies
--     where schemaname = 'public'
--       and tablename in ('quote_requests', 'bookings')
--     order by tablename, policyname;
--
-- b) claim_my_trips grants: expected {authenticated} only (no public/anon).
--    select proname, p.proacl
--      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--     where n.nspname = 'public' and p.proname = 'claim_my_trips';
--
-- c) Claimable rows for the guest in question (admin check; replace the email):
--    select
--      (select count(*) from public.quote_requests
--        where created_by is null and lower(trim(email)) = 'guest@example.com') as claimable_quotes,
--      (select count(*) from public.bookings
--        where guest_id is null and lower(trim(guest_email)) = 'guest@example.com') as claimable_bookings;
--    expected before the guest's first claim: >=1 each for the Abraham Lake row.
--    After Le runs the guest's claim: 0 / 0.