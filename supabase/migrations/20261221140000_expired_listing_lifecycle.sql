-- Derive curator expiry before the existing search, filter and facet CTEs.
create or replace function public.list_curation_v2(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  requested_status text := coalesce(nullif(p_query->>'status', ''), 'pending');
  requested_platform text := nullif(p_query->>'platform', '');
  requested_flag text := nullif(p_query->>'flag', '');
  search_text text := nullif(btrim(p_query->>'q'), '');
  search_pattern text;
  include_test boolean;
  page_size int;
  cursor_at timestamptz;
  cursor_id uuid;
begin
  if not private.is_curator(actor) then raise exception using errcode='42501', message='Curator access required'; end if;
  if p_query ? 'show_test' and jsonb_typeof(p_query->'show_test') is distinct from 'boolean' then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  include_test := coalesce((p_query->>'show_test')::boolean, false);
  page_size := coalesce((p_query->>'limit')::int, 30);
  cursor_at := (p_query#>>'{cursor,created_at}')::timestamptz;
  cursor_id := (p_query#>>'{cursor,id}')::uuid;
  if requested_status not in ('pending', 'needs_changes', 'approved', 'all')
     or requested_platform not in ('nobroker', 'magicbricks', 'nextflat', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
     or page_size not between 1 and 50
     or (cursor_at is null) <> (cursor_id is null) then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  search_pattern := '%' || replace(replace(replace(search_text, '!', '!!'), '%', '!%'), '_', '!_') || '%';

  return (
    with visible as (
      select sr.id, sr.state, sr.input_kind, issues.flags, sr.preview, sr.listing_id, sr.created_at,
        case when sr.assigned_to = actor then sr.reviewer_contact end as reviewer_contact,
        sr.state = 'pending' and sr.reviewer_contact is not null and sr.assigned_to is null as claimable,
        source.platform, case when source.platform = 'channel' then 'Channel'
          else regexp_replace(s.label, 'whatsapp', 'Channel', 'gi') end as source_label,
        loc.name as locality_name, loc.id as locality_id, urls.canonical_url, test_data.is_test,
        dates.posted_at
      from private.share_requests sr
      left join private.ingest_items i on i.id = sr.ingest_item_id
      left join private.ingest_sources s on s.id = i.source_id
      left join private.localities loc on loc.id = (sr.preview->>'locality_id')::uuid
      left join private.listings l on l.id = sr.listing_id
      left join private.hunt_items lead on lead.id = sr.lead_id
      left join private.user_profiles submitter on submitter.user_id = sr.owner_id
      left join private.user_profiles lead_owner on lead_owner.user_id = lead.owner_id
      cross join lateral (select coalesce(i.canonical_url, sr.preview->>'source_url') as canonical_url) urls
      cross join lateral (select private.curation_platform(urls.canonical_url, s.kind, s.handle) as platform) source
      cross join lateral (
        select coalesce(l.is_test or l.is_demo, false)
          or (sr.ingest_item_id is null and coalesce(submitter.email ilike '%@example.invalid', false))
          or coalesce(lead_owner.email ilike '%@example.invalid', false)
          or coalesce(urls.canonical_url ~* 'example\.invalid', false)
          or coalesce((sr.preview->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
      ) test_data
      cross join lateral (
        select coalesce(i.posted_at, (sr.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata') as posted_at
      ) dates
      cross join lateral (
        select case when sr.state in ('pending', 'needs_changes')
          and dates.posted_at < now() - interval '29 days'
          and array_position(sr.flags, 'expired') is null
          then array_append(sr.flags, 'expired') else sr.flags end as flags
      ) issues
      where (include_test or not test_data.is_test)
        and sr.state in ('pending', 'needs_changes', 'approved')
        and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
    ), status_rows as (
      select * from visible where requested_status = 'all' or state = requested_status
    ), search_rows as (
      select * from status_rows
      where (search_pattern is null
          or preview->>'title' ilike search_pattern escape '!'
          or locality_name ilike search_pattern escape '!'
          or canonical_url ilike search_pattern escape '!'
          or preview->>'source_url' ilike search_pattern escape '!')
    ), filtered as (
      select * from search_rows
      where (requested_platform is null or platform = requested_platform)
        and (requested_flag is null or requested_flag = any(flags))
    ), window_rows as (
      select * from filtered
      where cursor_at is null or (created_at, id) < (cursor_at, cursor_id)
      order by created_at desc, id desc
      limit page_size + 1
    ), page as (
      select * from window_rows order by created_at desc, id desc limit page_size
    ), flag_counts as (
      select flag, count(distinct search_rows.id) as count
      from search_rows cross join lateral unnest(flags) as issue(flag)
      where (requested_platform is null or platform = requested_platform)
      group by flag
    ), platform_counts as (
      select platform, count(distinct id) as count
      from search_rows
      where (requested_flag is null or requested_flag = any(flags))
      group by platform
    )
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg((to_jsonb(p) - 'locality_id') ||
        jsonb_build_object('duplicates', (
          select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]')
          from (
            select distinct v.id, v.title from private.visible_vacancies v
            where v.source_url is not null
              and lower(rtrim(v.source_url, '/')) in (
                lower(rtrim(p.canonical_url, '/')),
                lower(rtrim(p.preview->>'source_url', '/'))
              )
              and v.id is distinct from p.listing_id
              and (include_test or (not v.is_demo and not exists (
                select 1 from private.listings l where l.id = v.id and l.is_test
              )))
            order by v.id limit 5
          ) candidate
        )) order by p.created_at desc, p.id desc), '[]') from page p),
      'next_cursor', case when (select count(*) from window_rows) > page_size then (
        select jsonb_build_object('created_at', created_at, 'id', id)
        from page order by created_at, id limit 1
      ) end,
      'counts', (select jsonb_build_object(
        'pending', count(*) filter (where state = 'pending'),
        'needs_changes', count(*) filter (where state = 'needs_changes'),
        'approved', count(*) filter (where state = 'approved'),
        'filtered_total', (select count(*) from filtered)
      ) from visible),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f),
      'available_platforms', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc)
    )
  );
end
$$;

-- Expose only the expiry timestamp to the owner-scoped Hunt serializer.
create function private.saved_listing_expires_at(p_listing uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select expires_at from private.listings where id = p_listing
$$;
revoke all on function private.saved_listing_expires_at(uuid) from public, anon, authenticated, service_role;
grant execute on function private.saved_listing_expires_at(uuid) to gjh_hunt_writer;

create or replace function private.hunt_item_json(item private.hunt_items)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', item.id, 'title', item.title, 'category', item.category, 'city', item.city,
    'point', case when item.point is not null then
      jsonb_build_array(extensions.st_x(item.point), extensions.st_y(item.point)) end,
    'notes', item.notes, 'visit_date', item.visit_date, 'status', item.status,
    'rent_basis', item.rent_basis, 'charges', item.charges, 'snapshot', item.snapshot,
    'source_expires_at', case when item.source_kind = 'vacancy' then private.saved_listing_expires_at(item.source_id) end,
    'source_ref', case when item.source_id is not null then
      jsonb_build_object('kind', item.source_kind, 'id', item.source_id) end
  )
$$;

-- The enrichment worker still cleans withdrawn media for active or removed
-- listings. Time-expired listings are owned by the daily grace-period cleanup.
create or replace function public.claim_expired_photo_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  batch jsonb;
  lease uuid := gen_random_uuid();
begin
  update private.room_photos p set state = 'withdrawn', reserved_until = now()
  where p.state = 'attached' and not exists (
    select 1 from private.listings l
    where l.id = p.listing_id and (l.state = 'published' or l.expires_at <= now())
  );

  with candidates as (
    select p.id from private.room_photos p
    where p.state = 'withdrawn' and cleaned_at is null and reserved_until <= now()
      and (cleanup_until is null or cleanup_until <= now())
      and not exists (
        select 1 from private.listings l where l.id = p.listing_id and l.expires_at <= now()
      )
    order by reserved_until, id limit 20 for update skip locked
  ), pending as (
    update private.room_photos p set cleanup_lease = lease, cleanup_until = now() + interval '12 seconds'
    from candidates c where p.id = c.id returning p.thumbnail_key, p.detail_key
  )
  select coalesce(jsonb_agg(jsonb_build_array(thumbnail_key, detail_key)), '[]') into batch from pending;
  return jsonb_build_object('lease', lease, 'batch', batch);
end
$$;

-- Persist Storage paths when removing their photo rows so a failed or interrupted
-- Storage request can be retried by the next cleanup run.
create table private.expired_listing_asset_cleanup (
  path text primary key,
  queued_at timestamptz not null default now()
);
alter table private.expired_listing_asset_cleanup enable row level security;
revoke all on private.expired_listing_asset_cleanup from public, anon, authenticated, service_role;

create function public.cleanup_expired_listing_assets(p_grace_days int default 7, p_limit int default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grace interval := make_interval(days => greatest(1, least(90, coalesce(p_grace_days, 7))));
  batch_limit int := greatest(0, least(100, coalesce(p_limit, 100)));
  photos_purged int;
  curator_cleared int;
  storage_paths jsonb;
begin
  with candidates as (
    select p.id
    from private.room_photos p
    join private.listings l on l.id = p.listing_id
    where l.expires_at <= now() - grace and p.cleaned_at is null
      and (p.thumbnail_key is not null or p.detail_key is not null)
      and (p.cleanup_until is null or p.cleanup_until <= now())
    order by l.expires_at, p.id
    limit batch_limit
    for update of l, p skip locked
  ), purged as (
    delete from private.room_photos p using candidates c where p.id = c.id
    returning p.thumbnail_key, p.detail_key
  ), queued as (
    insert into private.expired_listing_asset_cleanup(path)
    select distinct asset.path from purged p
    cross join lateral (values (p.thumbnail_key), (p.detail_key)) asset(path)
    where asset.path is not null
    on conflict (path) do nothing
  )
  select count(*) into photos_purged from purged;

  select coalesce(jsonb_agg(path order by queued_at, path), '[]'::jsonb)
  into storage_paths
  from (
    select path, queued_at from private.expired_listing_asset_cleanup
    order by queued_at, path limit (batch_limit * 2)
  ) pending;

  with stale as (
    select sr.id from private.share_requests sr
    join private.ingest_items i on i.id = sr.ingest_item_id
    where sr.state = 'pending' and sr.listing_id is null
      and i.posted_at < now() - interval '29 days' - grace
    for update of i, sr skip locked
  )
  delete from private.share_requests sr using stale where sr.id = stale.id;
  get diagnostics curator_cleared = row_count;

  return jsonb_build_object('storage_paths', storage_paths, 'photos_purged', photos_purged, 'curator_cleared', curator_cleared);
end
$$;

create function public.finish_expired_listing_asset_cleanup(p_paths text[])
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from private.expired_listing_asset_cleanup q
  where q.path = any(p_paths)
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'tenant-listing-photos' and o.name = q.path
    );
  return not exists (
    select 1 from private.expired_listing_asset_cleanup q where q.path = any(p_paths)
  );
end
$$;

revoke all on function public.cleanup_expired_listing_assets(int, int),
  public.finish_expired_listing_asset_cleanup(text[]) from public, anon, authenticated, service_role;
grant execute on function public.cleanup_expired_listing_assets(int, int),
  public.finish_expired_listing_asset_cleanup(text[]) to service_role;
