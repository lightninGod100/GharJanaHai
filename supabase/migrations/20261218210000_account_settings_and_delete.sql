alter table private.user_profiles
  add column if not exists default_city text not null default 'Pune';

-- Keep the editable display name when Google refreshes sign-in details.
create or replace function private.sync_user_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.user_profiles (user_id, email, full_name, avatar_url, provider, created_at, last_sign_in_at)
  values (
    new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'),
    coalesce(new.raw_app_meta_data->>'provider', 'google'), new.created_at, new.last_sign_in_at
  )
  on conflict (user_id) do update set
    email = excluded.email,
    avatar_url = excluded.avatar_url,
    provider = excluded.provider,
    last_sign_in_at = excluded.last_sign_in_at;
  return new;
end
$$;

create function private.ensure_account(p_user_id uuid)
returns void language sql set search_path = '' as $$
  insert into private.user_profiles (user_id, email, full_name, avatar_url, provider, created_at, last_sign_in_at)
  select id, email, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'),
    coalesce(raw_user_meta_data->>'avatar_url', raw_user_meta_data->>'picture'),
    coalesce(raw_app_meta_data->>'provider', 'google'), created_at, last_sign_in_at
  from auth.users where id = p_user_id
    and not exists (select 1 from private.user_profiles where user_id = p_user_id)
  on conflict (user_id) do nothing;
$$;

create function public.get_my_account()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  profile private.user_profiles;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;
  perform private.ensure_account(actor);
  select * into strict profile from private.user_profiles where user_id = actor;
  return jsonb_build_object(
    'profile', to_jsonb(profile) - 'user_id',
    'counts', jsonb_build_object(
      'saved_leads', (select count(*) from private.hunt_items where owner_id = actor),
      'posted_rooms', (select count(*) from private.listings where owner_id = actor),
      'flat_searches', (select count(*) from private.search_buddies where owner_id = actor),
      'import_drafts', (select count(*) from private.imports where owner_id = actor and status <> 'saved')
    )
  );
end
$$;

create function public.update_my_profile(p_full_name text, p_default_city text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  display_name text := regexp_replace(coalesce(p_full_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  city text := regexp_replace(coalesce(p_default_city, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  profile private.user_profiles;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;
  if length(display_name) > 100 or length(city) not between 1 and 60 then
    raise exception using errcode = '22023', message = 'Invalid display name or default city';
  end if;
  perform private.ensure_account(actor);
  update private.user_profiles set full_name = nullif(display_name, ''), default_city = city
    where user_id = actor returning * into strict profile;
  return to_jsonb(profile) - 'user_id';
end
$$;

-- Storage objects must be removed through the Storage API before deleting their Auth owner.
create function public.account_storage_objects(p_user_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_id, 'name', name)), '[]'::jsonb)
  from storage.objects
  where owner_id = p_user_id::text
    or (bucket_id = 'hunt-source-private' and split_part(name, '/', 1) = p_user_id::text)
    or (bucket_id = 'tenant-listing-photos' and exists (
      select 1 from private.room_photos
      where owner_id = p_user_id and (thumbnail_key = name or detail_key = name)
    ));
$$;

create function private.cleanup_user_data(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update private.import_attachments set deleted_at = now()
    where owner_id = p_user_id and deleted_at is null;
  delete from private.imports where owner_id = p_user_id;
  delete from private.hunt_items where owner_id = p_user_id;
  delete from private.search_buddies where owner_id = p_user_id;
  delete from private.room_photos where owner_id = p_user_id;
  delete from private.listings where owner_id = p_user_id;
  delete from private.user_profiles where user_id = p_user_id;
end
$$;

-- PostgREST exposes public, so the service client uses this restricted wrapper.
create function public.cleanup_user_data(p_user_id uuid)
returns void language sql security definer set search_path = '' as $$
  select private.cleanup_user_data(p_user_id);
$$;

revoke all on function private.ensure_account(uuid), private.cleanup_user_data(uuid),
  public.get_my_account(), public.update_my_profile(text, text),
  public.account_storage_objects(uuid), public.cleanup_user_data(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_my_account(), public.update_my_profile(text, text) to authenticated;
grant usage on schema private to service_role;
grant execute on function private.cleanup_user_data(uuid), public.account_storage_objects(uuid),
  public.cleanup_user_data(uuid) to service_role;
