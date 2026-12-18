create table private.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  provider text not null default 'google',
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);

alter table private.user_profiles enable row level security;
revoke all on private.user_profiles from public, anon, authenticated, service_role;
grant select on private.user_profiles to authenticated;
create policy read_own_profile on private.user_profiles for select to authenticated
  using ((select auth.uid()) = user_id);

create function private.sync_user_profile()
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
    full_name = excluded.full_name,
    avatar_url = excluded.avatar_url,
    provider = excluded.provider,
    last_sign_in_at = excluded.last_sign_in_at;
  return new;
end
$$;

revoke all on function private.sync_user_profile() from public, anon, authenticated, service_role;

create trigger sync_user_profile
after insert or update of last_sign_in_at, raw_user_meta_data, email on auth.users
for each row execute function private.sync_user_profile();

insert into private.user_profiles (user_id, email, full_name, avatar_url, provider, created_at, last_sign_in_at)
select id, email, coalesce(raw_user_meta_data->>'full_name', raw_user_meta_data->>'name'),
  coalesce(raw_user_meta_data->>'avatar_url', raw_user_meta_data->>'picture'),
  coalesce(raw_app_meta_data->>'provider', 'google'), created_at, last_sign_in_at
from auth.users
on conflict (user_id) do nothing;

create table private.analytics_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('page_view', 'listing_view', 'save_listing', 'contact_click', 'import_complete')),
  path text not null,
  listing_kind text check (listing_kind in ('vacancy', 'place')),
  listing_id uuid,
  session_id text not null,
  user_id uuid,
  created_at timestamptz not null default now()
);

create index on private.analytics_events (created_at desc);
create index on private.analytics_events (event_type, listing_kind, listing_id);
create index on private.analytics_events (session_id, event_type, path, created_at desc);

alter table private.analytics_events enable row level security;
revoke all on private.analytics_events from public, anon, authenticated, service_role;

create table private.listing_view_counts (
  listing_kind text not null check (listing_kind in ('vacancy', 'place')),
  listing_id uuid not null,
  total_views integer not null default 0,
  last_viewed_at timestamptz not null default now(),
  primary key (listing_kind, listing_id)
);

alter table private.listing_view_counts enable row level security;
revoke all on private.listing_view_counts from public, anon, authenticated, service_role;

create function public.track_event(
  p_event_type text,
  p_path text,
  p_listing_kind text default null,
  p_listing_id uuid default null,
  p_session_id text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_path text := left(trim(p_path), 240);
  v_session_id text := coalesce(nullif(trim(p_session_id), ''), gen_random_uuid()::text);
  v_deduped boolean;
  v_total_views integer;
  v_now timestamptz;
begin
  if coalesce(p_event_type, '') not in ('page_view', 'listing_view', 'save_listing', 'contact_click', 'import_complete')
    or coalesce(v_path, '') = ''
    or length(v_session_id) > 240
    or (p_listing_kind is not null and p_listing_kind not in ('vacancy', 'place'))
  then
    raise exception using errcode = '22023', message = 'Invalid analytics event';
  end if;

  -- Serialize concurrent submissions for the same dedupe key.
  perform pg_advisory_xact_lock(hashtextextended(
    jsonb_build_array('analytics', v_session_id, p_event_type, v_path, p_listing_kind, p_listing_id)::text, 0
  ));
  v_now := clock_timestamp();

  select exists (
    select 1 from private.analytics_events
    where session_id = v_session_id and event_type = p_event_type and path = v_path
      and listing_kind is not distinct from p_listing_kind
      and listing_id is not distinct from p_listing_id
      and created_at >= v_now - interval '30 minutes'
  ) into v_deduped;

  if not v_deduped then
    insert into private.analytics_events (event_type, path, listing_kind, listing_id, session_id, user_id, created_at)
    values (p_event_type, v_path, p_listing_kind, p_listing_id, v_session_id, auth.uid(), v_now);
  end if;

  if p_event_type = 'listing_view' and p_listing_kind is not null and p_listing_id is not null then
    if v_deduped then
      select total_views into v_total_views from private.listing_view_counts
      where listing_kind = p_listing_kind and listing_id = p_listing_id;
    else
      insert into private.listing_view_counts as counts (listing_kind, listing_id, total_views, last_viewed_at)
      values (p_listing_kind, p_listing_id, 1, v_now)
      on conflict (listing_kind, listing_id) do update set
        total_views = counts.total_views + 1,
        last_viewed_at = greatest(counts.last_viewed_at, excluded.last_viewed_at)
      returning total_views into v_total_views;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'deduped', v_deduped, 'total_views', v_total_views);
end
$$;

create function public.listing_view_count(p_listing_kind text, p_listing_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((
    select total_views from private.listing_view_counts
    where listing_kind = p_listing_kind and listing_id = p_listing_id
  ), 0);
$$;

create function public.hot_listings(p_limit integer default 6)
returns table (listing_kind text, listing_id uuid, total_views integer, last_viewed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select counts.listing_kind, counts.listing_id, counts.total_views, counts.last_viewed_at
  from private.listing_view_counts as counts
  order by counts.total_views desc, counts.last_viewed_at desc
  limit least(greatest(coalesce(p_limit, 6), 1), 24);
$$;

revoke all on function public.track_event(text, text, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.listing_view_count(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.hot_listings(integer) from public, anon, authenticated, service_role;
grant execute on function public.track_event(text, text, text, uuid, text) to anon, authenticated;
grant execute on function public.listing_view_count(text, uuid) to anon, authenticated;
grant execute on function public.hot_listings(integer) to anon, authenticated;
