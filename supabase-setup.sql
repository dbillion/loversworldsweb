-- Loversworlds secure account and gallery schema.
-- This is the reproducible schema for the connected Supabase project.
-- Storage bucket "memories" is PRIVATE. Never change it to public.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text, avatar_url text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.galleries (
 id uuid primary key default gen_random_uuid(),
 name text not null check(char_length(name) between 1 and 100),
 visibility text not null default 'private' check(visibility in ('private','shared')),
 owner_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table if not exists public.gallery_members (
 gallery_id uuid not null references public.galleries(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'member' check(role in ('owner','member')),
 joined_at timestamptz not null default now(),
 primary key(gallery_id,user_id)
);
create table if not exists public.gallery_invites (
 id uuid primary key default gen_random_uuid(),
 gallery_id uuid not null references public.galleries(id) on delete cascade,
 invited_email text not null, invited_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(), accepted_at timestamptz,
 unique(gallery_id,invited_email)
);
create table if not exists public.gallery_photos (
 id uuid primary key default gen_random_uuid(),
 gallery_id uuid not null references public.galleries(id) on delete cascade,
 storage_path text not null unique,
 filename text not null check(char_length(filename)<=255),
 uploaded_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);

create index if not exists gallery_members_user_idx on public.gallery_members(user_id);
create index if not exists gallery_photos_gallery_created_idx on public.gallery_photos(gallery_id,created_at desc);
create index if not exists gallery_invites_email_idx on public.gallery_invites(lower(invited_email));
create index if not exists galleries_owner_idx on public.galleries(owner_id);
create index if not exists gallery_invites_invited_by_idx on public.gallery_invites(invited_by);
create index if not exists gallery_photos_uploaded_by_idx on public.gallery_photos(uploaded_by);

alter table public.profiles enable row level security;
alter table public.galleries enable row level security;
alter table public.gallery_members enable row level security;
alter table public.gallery_invites enable row level security;
alter table public.gallery_photos enable row level security;

drop policy if exists "Profiles visible to authenticated users" on public.profiles;
create policy "Profiles visible to authenticated users" on public.profiles for select to authenticated using(true);
drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile" on public.profiles for insert to authenticated with check(id=(select auth.uid()));
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update to authenticated using(id=(select auth.uid())) with check(id=(select auth.uid()));

create or replace function public.loversworlds_is_gallery_member(p_gallery_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.gallery_members where gallery_id=p_gallery_id and user_id=(select auth.uid()));
$$;
create or replace function public.loversworlds_is_gallery_owner(p_gallery_id uuid)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from public.galleries where id=p_gallery_id and owner_id=(select auth.uid()));
$$;

drop policy if exists "Members can view galleries" on public.galleries;
create policy "Members can view galleries" on public.galleries for select to authenticated using(public.loversworlds_is_gallery_member(id));
drop policy if exists "Authenticated users can create galleries" on public.galleries;
create policy "Authenticated users can create galleries" on public.galleries for insert to authenticated with check(owner_id=(select auth.uid()));
drop policy if exists "Owners can update galleries" on public.galleries;
create policy "Owners can update galleries" on public.galleries for update to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
drop policy if exists "Owners can delete galleries" on public.galleries;
create policy "Owners can delete galleries" on public.galleries for delete to authenticated using(owner_id=(select auth.uid()));

drop policy if exists "Members can see gallery membership" on public.gallery_members;
create policy "Members can see gallery membership" on public.gallery_members for select to authenticated using(user_id=(select auth.uid()) or public.loversworlds_is_gallery_owner(gallery_id));

drop policy if exists "Inviters and invitees can view invites" on public.gallery_invites;
create policy "Inviters and invitees can view invites" on public.gallery_invites for select to authenticated using(
 invited_by=(select auth.uid()) or lower(invited_email)=lower(coalesce((select auth.jwt())->>'email',''))
);

drop policy if exists "Members can view photos" on public.gallery_photos;
create policy "Members can view photos" on public.gallery_photos for select to authenticated using(
 exists(select 1 from public.gallery_members gm where gm.gallery_id=gallery_photos.gallery_id and gm.user_id=(select auth.uid()))
);
drop policy if exists "Members can upload photos" on public.gallery_photos;
create policy "Members can upload photos" on public.gallery_photos for insert to authenticated with check(
 uploaded_by=(select auth.uid()) and exists(select 1 from public.gallery_members gm where gm.gallery_id=gallery_photos.gallery_id and gm.user_id=(select auth.uid()))
);
drop policy if exists "Uploader or owner can delete photos" on public.gallery_photos;
create policy "Uploader or owner can delete photos" on public.gallery_photos for delete to authenticated using(
 uploaded_by=(select auth.uid()) or exists(select 1 from public.galleries g where g.id=gallery_photos.gallery_id and g.owner_id=(select auth.uid()))
);

create or replace function public.create_loversworlds_gallery(p_name text,p_visibility text default 'private')
returns uuid language plpgsql security definer set search_path=public as $$
declare new_gallery_id uuid;
begin
 if auth.uid() is null then raise exception 'Sign in is required'; end if;
 if p_visibility not in ('private','shared') then raise exception 'Invalid gallery visibility'; end if;
 insert into public.galleries(name,visibility,owner_id) values(trim(p_name),p_visibility,auth.uid()) returning id into new_gallery_id;
 insert into public.gallery_members(gallery_id,user_id,role) values(new_gallery_id,auth.uid(),'owner');
 return new_gallery_id;
end; $$;

create or replace function public.invite_loversworlds_member(p_gallery_id uuid,p_email text)
returns void language plpgsql security definer set search_path=public as $$
declare normalized_email text:=lower(trim(p_email));
begin
 if auth.uid() is null then raise exception 'Sign in is required'; end if;
 if not exists(select 1 from public.galleries where id=p_gallery_id and owner_id=auth.uid()) then raise exception 'Only the gallery owner can invite people'; end if;
 if normalized_email='' or position('@' in normalized_email)<2 then raise exception 'Enter a valid email address'; end if;
 insert into public.gallery_invites(gallery_id,invited_email,invited_by) values(p_gallery_id,normalized_email,auth.uid())
 on conflict(gallery_id,invited_email) do update set invited_by=excluded.invited_by,accepted_at=null,created_at=now();
end; $$;

create or replace function public.accept_loversworlds_invites()
returns integer language plpgsql security definer set search_path=public as $$
declare accepted_count integer;
begin
 if auth.uid() is null then raise exception 'Sign in is required'; end if;
 insert into public.gallery_members(gallery_id,user_id,role)
 select gi.gallery_id,auth.uid(),'member' from public.gallery_invites gi
 where lower(gi.invited_email)=lower(coalesce(auth.jwt()->>'email','')) and gi.accepted_at is null
 on conflict(gallery_id,user_id) do nothing;
 get diagnostics accepted_count=row_count;
 update public.gallery_invites set accepted_at=now()
 where lower(invited_email)=lower(coalesce(auth.jwt()->>'email','')) and accepted_at is null;
 return accepted_count;
end; $$;

create or replace function public.handle_loversworlds_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.profiles(id,display_name,avatar_url) values(
  new.id,coalesce(new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'),new.raw_user_meta_data->>'avatar_url'
 ) on conflict(id) do nothing;
 return new;
end; $$;
drop trigger if exists on_loversworlds_auth_user_created on auth.users;
create trigger on_loversworlds_auth_user_created after insert on auth.users for each row execute procedure public.handle_loversworlds_new_user();

revoke all on function public.create_loversworlds_gallery(text,text) from public,anon,authenticated;
revoke all on function public.invite_loversworlds_member(uuid,text) from public,anon,authenticated;
revoke all on function public.accept_loversworlds_invites() from public,anon,authenticated;
revoke all on function public.loversworlds_is_gallery_member(uuid) from public,anon,authenticated;
revoke all on function public.loversworlds_is_gallery_owner(uuid) from public,anon,authenticated;
revoke all on function public.handle_loversworlds_new_user() from public,anon,authenticated;
grant execute on function public.create_loversworlds_gallery(text,text) to authenticated;
grant execute on function public.invite_loversworlds_member(uuid,text) to authenticated;
grant execute on function public.accept_loversworlds_invites() to authenticated;
grant execute on function public.loversworlds_is_gallery_member(uuid) to authenticated;
grant execute on function public.loversworlds_is_gallery_owner(uuid) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('memories','memories',false,8388608,array['image/jpeg','image/png','image/webp','image/gif'])
on conflict(id) do update set public=false,file_size_limit=8388608,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Visitors can upload memory images" on storage.objects;
drop policy if exists "Authenticated members can upload gallery memories" on storage.objects;
create policy "Authenticated members can upload gallery memories" on storage.objects for insert to authenticated with check(
 bucket_id='memories' and public.loversworlds_is_gallery_member(((storage.foldername(name))[1])::uuid)
 and (storage.foldername(name))[2]=(select auth.uid())::text
);
drop policy if exists "Gallery members can read memory images" on storage.objects;
create policy "Gallery members can read memory images" on storage.objects for select to authenticated using(
 bucket_id='memories' and public.loversworlds_is_gallery_member(((storage.foldername(name))[1])::uuid)
);
drop policy if exists "Uploader or gallery owner can delete memory images" on storage.objects;
create policy "Uploader or gallery owner can delete memory images" on storage.objects for delete to authenticated using(
 bucket_id='memories' and (
  (storage.foldername(storage.objects.name))[2]=(select auth.uid())::text
  or exists(select 1 from public.galleries g where g.id=((storage.foldername(storage.objects.name))[1])::uuid and g.owner_id=(select auth.uid()))
 )
);

-- Shared relationship story / "How Our Story Began".
create table if not exists public.relationship_stories (
 id uuid primary key default gen_random_uuid(), gallery_id uuid not null unique references public.galleries(id) on delete cascade,
 title text not null default 'How Our Story Began' check(char_length(title) between 1 and 120), met_on date,
 where_met text not null default '' check(char_length(where_met)<=240),
 first_move_by text not null default 'not_sure' check(first_move_by in ('partner_a','partner_b','both','not_sure')),
 asked_first_by text not null default 'not_sure' check(asked_first_by in ('partner_a','partner_b','both','not_sure')),
 yes_by text not null default 'not_sure' check(yes_by in ('partner_a','partner_b','both','not_sure')),
 yes_after_value numeric(10,2), yes_after_unit text not null default 'days' check(yes_after_unit in ('minutes','hours','days','weeks','months','years','not_sure')),
 first_message text not null default '' check(char_length(first_message)<=2000), first_date text not null default '' check(char_length(first_date)<=2000),
 first_impression_a text not null default '' check(char_length(first_impression_a)<=2000), first_impression_b text not null default '' check(char_length(first_impression_b)<=2000),
 turning_point text not null default '' check(char_length(turning_point)<=4000), partner_story_a text not null default '' check(char_length(partner_story_a)<=6000),
 partner_story_b text not null default '' check(char_length(partner_story_b)<=6000), shared_story text not null default '' check(char_length(shared_story)<=10000),
 milestones jsonb not null default '[]'::jsonb check(jsonb_typeof(milestones)='array'),
 created_by uuid not null references auth.users(id) on delete cascade, updated_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists relationship_stories_gallery_idx on public.relationship_stories(gallery_id);
alter table public.relationship_stories enable row level security;
drop policy if exists "Couple members can read their relationship story" on public.relationship_stories;
create policy "Couple members can read their relationship story" on public.relationship_stories for select to authenticated using(public.loversworlds_is_gallery_member(gallery_id));
drop policy if exists "Couple members can create their relationship story" on public.relationship_stories;
create policy "Couple members can create their relationship story" on public.relationship_stories for insert to authenticated with check(public.loversworlds_is_gallery_member(gallery_id) and created_by=(select auth.uid()) and updated_by=(select auth.uid()));
drop policy if exists "Couple members can update their relationship story" on public.relationship_stories;
create policy "Couple members can update their relationship story" on public.relationship_stories for update to authenticated using(public.loversworlds_is_gallery_member(gallery_id)) with check(public.loversworlds_is_gallery_member(gallery_id) and updated_by=(select auth.uid()));
grant select,insert,update on public.relationship_stories to authenticated;
revoke all on public.relationship_stories from anon;
do $$ begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='relationship_stories') then alter publication supabase_realtime add table public.relationship_stories; end if; end $$;
