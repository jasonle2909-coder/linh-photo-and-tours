-- backend/fix-booking-insert.sql — order-20261220-110544
-- Symptom: admin proposal INSERT -> "[42501] permission denied for table bookings",
-- while the dashboard SELECT works on the same session.
-- "permission denied for table" is a TABLE-privilege error (an RLS violation would
-- instead say "new row violates row-level security policy"), so the authenticated
-- role's INSERT privilege is missing from PostgREST's effective cache. Most likely
-- cause: fix-grants.sql was run but never followed by a PostgREST schema reload, so
-- cached grants still predate it (SELECT worked because it was cached earlier).
-- Idempotent: safe to re-run. Run in the Supabase SQL editor, then retry the proposal.

-- 1) Re-assert privileges (catalog level; table-level ALL covers every column,
--    including guest_name/guest_email added by fix-anon-booking.sql).
grant usage on schema public to authenticated, anon;
grant all on table public.bookings to authenticated;
grant all on all sequences in schema public to authenticated;

-- 2) Policy/function privileges: bookings_admin_all calls public.is_admin();
--    bookings.id defaults to gen_random_uuid() (pg_catalog builtin, public exec).
grant execute on function public.is_admin() to authenticated, anon, service_role;

-- 3) Force PostgREST to drop its cached schema/grants (the likely culprit).
notify pgrst, 'reload schema';