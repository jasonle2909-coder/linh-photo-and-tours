-- ============================================================================
-- Linh Photo and Tours — Supabase schema
-- Backend Part B-prep deliverable. Apply via Supabase Dashboard SQL Editor
-- (paste + Run) or supabase CLI (db push). Auth = email magic link only.
-- All tables have RLS enabled. Publishable/anon key is public-safe; RLS guards
-- data. NEVER put a service_role key in browser code.
-- ============================================================================

-- ============ EXTENSIONS ============
create extension if not exists "pgcrypto";  -- gen_random_uuid()

-- ============ PROFILES / MEMBERS ============
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text,
  role        text not null default 'guest' check (role in ('guest','admin')),
  past_guest  boolean not null default false,
  can_refer   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Auto-create a profile row when a user signs in via magic link.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role)
  values (new.id, new.email, 'guest')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============ TOURS ============
create table if not exists public.tours (
  id               uuid primary key default gen_random_uuid(),
  slug             text unique not null,
  name_vi          text not null,
  name_en          text,
  description_vi   text,
  description_en   text,
  price_cad        numeric(10,2),
  deposit_percent  numeric(5,2),
  cover_image      text,
  published        boolean not null default false,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ============ TESTIMONIALS ============
create table if not exists public.testimonials (
  id          uuid primary key default gen_random_uuid(),
  author      text,
  body        text not null,
  tour_id     uuid references public.tours(id) on delete set null,
  rating      integer check (rating between 1 and 5),
  published   boolean not null default false,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

-- ============ SETTINGS / PAGE CONTENT ============
create table if not exists public.settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.page_content (
  id          uuid primary key default gen_random_uuid(),
  page        text not null,
  section     text not null,
  content     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  unique (page, section)
);

-- ============ QUOTE REQUESTS (Book Now) ============
create table if not exists public.quote_requests (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  email            text,
  phone            text,
  tour_slug        text,
  tour_id          uuid references public.tours(id) on delete set null,
  preferred_date   date,
  guests           integer,
  message          text,
  heard_from       text,
  status           text not null default 'new'
                   check (status in ('new','proposal_sent','closed')),
  linked_booking_id uuid,                 -- set when admin converts to booking
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ============ BOOKINGS ============
create table if not exists public.bookings (
  id               uuid primary key default gen_random_uuid(),
  guest_id         uuid references public.profiles(id) on delete cascade,
  tour_id          uuid references public.tours(id) on delete set null,
  tour_slug        text,
  date             date,
  guests           integer,
  pickup           text,
  total            numeric(10,2),
  deposit_percent  numeric(5,2),
  deposit_amount   numeric(10,2),
  balance_due_date date,
  status           text not null default 'pending'
                   check (status in ('pending','confirmed','paid','cancelled','completed')),
  quote_request_id uuid references public.quote_requests(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ============ REFUND REQUESTS ============
create table if not exists public.refund_requests (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid references public.bookings(id) on delete cascade,
  guest_id    uuid references public.profiles(id) on delete cascade,
  reason      text,
  status      text not null default 'requested'
              check (status in ('requested','approved','denied','refunded')),
  created_at  timestamptz not null default now()
);

-- ============ REFERRALS ============
create table if not exists public.referrals (
  id             uuid primary key default gen_random_uuid(),
  referrer_id    uuid references public.profiles(id) on delete cascade,
  nominee_name   text not null,
  nominee_email  text not null,
  status         text not null default 'submitted'
                 check (status in ('submitted','contacted','booked','declined')),
  created_at     timestamptz not null default now()
);

-- ============ INBOX MESSAGES (admin) ============
create table if not exists public.inbox_messages (
  id          uuid primary key default gen_random_uuid(),
  from_email  text,
  subject     text,
  body        text,
  status      text not null default 'new' check (status in ('new','read','archived')),
  created_at  timestamptz not null default now()
);

-- ============ ROW LEVEL SECURITY ============
alter table public.profiles        enable row level security;
alter table public.tours           enable row level security;
alter table public.testimonials    enable row level security;
alter table public.settings        enable row level security;
alter table public.page_content    enable row level security;
alter table public.quote_requests  enable row level security;
alter table public.bookings        enable row level security;
alter table public.refund_requests enable row level security;
alter table public.referrals       enable row level security;
alter table public.inbox_messages  enable row level security;

-- Helper: is the current user an admin?
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- PROFILES: own row; admin all
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (id = auth.uid() or public.is_admin());

-- TOURS: public read published; admin all
drop policy if exists tours_select_published on public.tours;
create policy tours_select_published on public.tours
  for select using (published = true or public.is_admin());
drop policy if exists tours_admin_all on public.tours;
create policy tours_admin_all on public.tours
  for all using (public.is_admin()) with check (public.is_admin());

-- TESTIMONIALS: public read published; admin all
drop policy if exists testimonials_select_published on public.testimonials;
create policy testimonials_select_published on public.testimonials
  for select using (published = true or public.is_admin());
drop policy if exists testimonials_admin_all on public.testimonials;
create policy testimonials_admin_all on public.testimonials
  for all using (public.is_admin()) with check (public.is_admin());

-- SETTINGS / PAGE_CONTENT: public read; admin write
drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings for select using (true);
drop policy if exists settings_admin_all on public.settings;
create policy settings_admin_all on public.settings
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists page_content_select on public.page_content;
create policy page_content_select on public.page_content for select using (true);
drop policy if exists page_content_admin_all on public.page_content;
create policy page_content_admin_all on public.page_content
  for all using (public.is_admin()) with check (public.is_admin());

-- QUOTE_REQUESTS: anon INSERT; owner/admin read; admin all
drop policy if exists quote_insert_any on public.quote_requests;
create policy quote_insert_any on public.quote_requests
  for insert with check (true);
drop policy if exists quote_select_own on public.quote_requests;
create policy quote_select_own on public.quote_requests
  for select using (created_by = auth.uid() or public.is_admin());
drop policy if exists quote_admin_all on public.quote_requests;
create policy quote_admin_all on public.quote_requests
  for all using (public.is_admin()) with check (public.is_admin());

-- BOOKINGS: guest sees own (My Trips); admin all
drop policy if exists bookings_select_own on public.bookings;
create policy bookings_select_own on public.bookings
  for select using (guest_id = auth.uid() or public.is_admin());
drop policy if exists bookings_admin_all on public.bookings;
create policy bookings_admin_all on public.bookings
  for all using (public.is_admin()) with check (public.is_admin());

-- REFUND_REQUESTS: guest own; admin all
drop policy if exists refund_select_own on public.refund_requests;
create policy refund_select_own on public.refund_requests
  for select using (guest_id = auth.uid() or public.is_admin());
drop policy if exists refund_insert_own on public.refund_requests;
create policy refund_insert_own on public.refund_requests
  for insert with check (guest_id = auth.uid() or public.is_admin());
drop policy if exists refund_admin_all on public.refund_requests;
create policy refund_admin_all on public.refund_requests
  for all using (public.is_admin()) with check (public.is_admin());

-- REFERRALS: guest own; admin all
drop policy if exists referrals_select_own on public.referrals;
create policy referrals_select_own on public.referrals
  for select using (referrer_id = auth.uid() or public.is_admin());
drop policy if exists referrals_insert_own on public.referrals;
create policy referrals_insert_own on public.referrals
  for insert with check (referrer_id = auth.uid() or public.is_admin());
drop policy if exists referrals_admin_all on public.referrals;
create policy referrals_admin_all on public.referrals
  for all using (public.is_admin()) with check (public.is_admin());

-- INBOX_MESSAGES: admin only
drop policy if exists inbox_admin_all on public.inbox_messages;
create policy inbox_admin_all on public.inbox_messages
  for all using (public.is_admin()) with check (public.is_admin());

-- ============ STORAGE: photo uploads ============
-- Bucket 'tour-photos': public read, admin write. File-size / MIME limits are
-- configured in the Supabase dashboard (Storage -> bucket -> settings) and
-- validated app-side; they are not enforced by this SQL.
insert into storage.buckets (id, name, public)
values ('tour-photos', 'tour-photos', true)
on conflict (id) do nothing;

drop policy if exists "tour_photos_public_read" on storage.objects;
create policy "tour_photos_public_read" on storage.objects
  for select using (bucket_id = 'tour-photos');

drop policy if exists "tour_photos_admin_insert" on storage.objects;
create policy "tour_photos_admin_insert" on storage.objects
  for insert with check (bucket_id = 'tour-photos' and public.is_admin());

drop policy if exists "tour_photos_admin_update" on storage.objects;
create policy "tour_photos_admin_update" on storage.objects
  for update using (bucket_id = 'tour-photos' and public.is_admin());

drop policy if exists "tour_photos_admin_delete" on storage.objects;
create policy "tour_photos_admin_delete" on storage.objects
  for delete using (bucket_id = 'tour-photos' and public.is_admin());

-- ============ TABLE-LEVEL GRANTS (required for API roles; RLS still filters rows) ============
-- Without these, anon/authenticated hit "permission denied for table" (42501) even with RLS policies.
grant usage on schema public to anon, authenticated, service_role;

-- Public content: readable by guests and logged-in users.
grant select on public.tours, public.testimonials, public.settings, public.page_content to anon, authenticated;

-- Quote requests: guests (anon) and logged-in users may submit.
grant insert on public.quote_requests to anon, authenticated;

-- Logged-in users + admin: full table access (RLS policies above enforce row-level access).
grant all on all tables in schema public to authenticated, service_role;

-- ============ SEED (structural only — no invented content) ============
insert into public.settings (key, value) values
  ('site', '{"lang":"vi"}'::jsonb)
on conflict (key) do nothing;

insert into public.page_content (page, section, content) values
  ('home', 'hero', '{}'::jsonb),
  ('home', 'about', '{}'::jsonb)
on conflict (page, section) do nothing;

-- NOTE: promote the first admin manually after first login:
--   update public.profiles set role = 'admin' where email = '<le-email>';