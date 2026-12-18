# Linh Photo and Tours — Backend Wiring Plan (Supabase)

Backend Part B-prep deliverable. Supabase project (Le): **linh-photo-and-tours**,
region **us-east-2**. Auth: email magic link only (no password). All tables RLS.
Publishable key is public-safe; RLS guards data. Never use a service_role key in
browser code or chat.

## Parts (each 15-min cap · Fable pipeline for coding · keep-alive ping)

### Part C — Connect + schema apply
- Test connection from PC: REST root + auth health with the publishable key.
- `backend/config.js` (project URL + publishable key) + supabase-js client stub.
  Do NOT change live Book Now behavior yet.
- Le applies `backend/schema.sql` via Supabase Dashboard SQL Editor (paste + Run)
  — recommended, no CLI install. (Alternative: supabase CLI login/link/db push.)
- Le sets Auth → URL Configuration: site URL `https://linhphoto.ca`, redirect
  URLs `https://linhphoto.ca/**` and `http://localhost:8010/**`; magic link on.

### Part D — Book Now + auth
- Wire Book Now form → INSERT into `quote_requests` (anon insert allowed).
- Magic-link auth: `supabase.auth.signInWithOtp({ email })`; session handling.

### Part E — My Trips + referrals
- My Trips: SELECT `bookings` where `guest_id = auth.uid()` (RLS own rows).
- Referrals: INSERT `referrals` (`referrer_id = auth.uid()`).

### Part F — Admin pages
- Admin gate via `profiles.role = 'admin'` (`is_admin()`).
- CRUD tours, testimonials, settings/page_content; manage quote_requests,
  bookings, refund_requests, referrals, inbox_messages.

### Part G — Photo storage
- Bucket `tour-photos` (public read, admin write).
- Wire admin upload buttons → `supabase.storage` upload; enforce size/MIME
  limits in the dashboard and app-side validation.

### Part H — Test + deploy
- End-to-end test: Book Now, magic-link auth, My Trips, admin CRUD, uploads.
- Deploy: rebuild the static site with the wired frontend; keep GitHub Pages.

## Keep-alive (avoid Supabase free-tier pause)
Free tier pauses after ~1 week idle. Ping weekly (scheduled health query or a
small cron hitting the REST root) to keep the project active.

## Security notes
- Publishable/anon key: safe in browser code (RLS enforced).
- Service_role key + DB password: NEVER in chat or client code.
- Admin actions gated by RLS policies + `is_admin()` role check.