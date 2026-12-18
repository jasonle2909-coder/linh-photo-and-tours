-- Linh Photo and Tours — Part G: photo storage (tour-photos bucket).
-- Idempotent: safe to re-run.
--
-- BUCKET: create it first. Recommended — Dashboard: Storage -> "New bucket" ->
--   Bucket id "tour-photos", check "Public bucket". The INSERT below also creates it
--   if your SQL editor role may write storage.buckets; if that statement errors,
--   create the bucket in the Dashboard instead, then re-run this file.

insert into storage.buckets (id, name, public)
values ('tour-photos', 'tour-photos', true)
on conflict (id) do nothing;

-- Public read: anyone can view uploaded photos.
drop policy if exists "tour_photos_public_read" on storage.objects;
create policy "tour_photos_public_read"
  on storage.objects for select
  using (bucket_id = 'tour-photos');

-- Admin write: only admins may upload / update / delete.
drop policy if exists "tour_photos_admin_insert" on storage.objects;
create policy "tour_photos_admin_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'tour-photos' and (select public.is_admin()));

drop policy if exists "tour_photos_admin_update" on storage.objects;
create policy "tour_photos_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'tour-photos' and (select public.is_admin()));

drop policy if exists "tour_photos_admin_delete" on storage.objects;
create policy "tour_photos_admin_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'tour-photos' and (select public.is_admin()));