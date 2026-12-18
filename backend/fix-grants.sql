-- Linh Photo & Tours — Part D fix: table-level GRANTs for the API roles.
-- WHY: schema.sql enabled RLS + policies but omitted GRANTs, so the anon role
--      gets "permission denied for table quote_requests" (Postgres 42501) and a
--      guest Book Now submit cannot INSERT. GRANTs are table-level privileges;
--      the RLS policies still decide WHICH rows are visible/editable.
-- HOW: Supabase Dashboard > SQL Editor > New query > paste this > Run.
--      GRANT statements are idempotent — safe to run more than once.

grant usage on schema public to anon, authenticated, service_role;

-- Public content: readable by guests and logged-in users.
grant select on public.tours, public.testimonials, public.settings, public.page_content to anon, authenticated;

-- Quote requests: guests (anon) and logged-in users may submit.
grant insert on public.quote_requests to anon, authenticated;

-- Logged-in users + admin: full table access (RLS policies enforce row-level access).
grant all on all tables in schema public to authenticated, service_role;

-- After running: a guest Book Now submit should INSERT into quote_requests (status 'new').