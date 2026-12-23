-- Loversworlds: secure one-use guest invitations and realtime photo events.
-- Apply to the existing Supabase project; gallery photos remain in the private Storage bucket.
create table if not exists public.gallery_guest_invites (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gallery_guest_invites_gallery_idx on public.gallery_guest_invites(gallery_id, created_at desc);
alter table public.gallery_guest_invites enable row level security;
revoke all on public.gallery_guest_invites from public, anon, authenticated;

create or replace function public.create_loversworlds_guest_invite(p_gallery_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; v_visibility text; v_token text; v_active integer;
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;
  select owner_id, visibility into v_owner, v_visibility from public.galleries where id = p_gallery_id;
  if not found or v_owner <> auth.uid() then raise exception 'Only the gallery owner can invite a guest'; end if;
  if v_visibility <> 'shared' then raise exception 'Change this gallery to shared before inviting a guest'; end if;
  select count(*) into v_active from public.gallery_guest_invites
    where gallery_id = p_gallery_id and accepted_at is null and expires_at > now();
  if v_active >= 5 then raise exception 'This gallery already has five active guest links'; end if;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.gallery_guest_invites(gallery_id, token_hash, created_by)
  values (p_gallery_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), auth.uid());
  return v_token;
end; $$;

create or replace function public.join_loversworlds_gallery(p_token text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_invite public.gallery_guest_invites%rowtype; v_visibility text;
begin
  if auth.uid() is null then raise exception 'Create or sign in to a guest account first'; end if;
  if p_token is null or length(trim(p_token)) < 32 or length(trim(p_token)) > 128 then
    raise exception 'This guest invitation link is invalid';
  end if;
  select * into v_invite from public.gallery_guest_invites
    where token_hash = encode(sha256(convert_to(trim(p_token), 'UTF8')), 'hex') for update;
  if not found then raise exception 'This guest invitation link is invalid or has expired'; end if;
  if v_invite.expires_at <= now() then raise exception 'This guest invitation link has expired'; end if;
  if v_invite.accepted_at is not null and v_invite.accepted_by is distinct from auth.uid() then
    raise exception 'This guest invitation has already been used';
  end if;
  select visibility into v_visibility from public.galleries where id = v_invite.gallery_id;
  if v_visibility <> 'shared' then raise exception 'This gallery is no longer shared'; end if;
  insert into public.gallery_members(gallery_id, user_id, role)
  values (v_invite.gallery_id, auth.uid(), 'member') on conflict (gallery_id, user_id) do nothing;
  update public.gallery_guest_invites set accepted_by = auth.uid(), accepted_at = coalesce(accepted_at, now())
    where id = v_invite.id;
  return v_invite.gallery_id;
end; $$;

revoke all on function public.create_loversworlds_guest_invite(uuid) from public, anon, authenticated;
revoke all on function public.join_loversworlds_gallery(text) from public, anon, authenticated;
grant execute on function public.create_loversworlds_guest_invite(uuid) to authenticated;
grant execute on function public.join_loversworlds_gallery(text) to authenticated;

alter table public.gallery_photos replica identity full;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='gallery_photos') then
    alter publication supabase_realtime add table public.gallery_photos;
  end if;
end $$;

