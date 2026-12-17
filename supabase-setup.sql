-- Loversworlds shared gallery setup (Supabase SQL Editor)
-- This deliberately permits public viewing and anonymous uploads.
-- Do not put a Supabase service-role key in the website.

create extension if not exists pgcrypto;

create table if not exists public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  filename text not null check (char_length(filename) <= 255),
  image_url text not null,
  created_at timestamptz not null default now()
);

alter table public.gallery_photos enable row level security;

drop policy if exists "Public can view gallery photos" on public.gallery_photos;
create policy "Public can view gallery photos"
  on public.gallery_photos for select to anon, authenticated
  using (true);

drop policy if exists "Visitors can add gallery photos" on public.gallery_photos;
create policy "Visitors can add gallery photos"
  on public.gallery_photos for insert to anon, authenticated
  with check (true);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('memories', 'memories', true, 8388608, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Visitors can upload memory images" on storage.objects;
create policy "Visitors can upload memory images"
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'memories');
