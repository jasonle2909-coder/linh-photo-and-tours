-- Linh Photo and Tours — Part G: anonymous bookings.
-- Idempotent: safe to re-run. Lets a proposal create a booking for a guest who is
-- not logged in yet (no auth user), storing the guest name/email on the booking.

-- 1. guest_id becomes nullable (anonymous bookings have no auth user).
alter table public.bookings alter column guest_id drop not null;

-- 2. guest_name / guest_email columns (added if missing).
alter table public.bookings add column if not exists guest_name text;
alter table public.bookings add column if not exists guest_email text;

-- RLS is unchanged and already covers this:
--   - admin: full access via the is_admin() policies.
--   - guest: the "select own" policy uses guest_id = auth.uid(); anonymous bookings
--     have guest_id NULL, so they are visible only to admins (correct).
-- No new policies are needed.