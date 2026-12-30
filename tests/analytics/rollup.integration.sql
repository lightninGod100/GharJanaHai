\set ON_ERROR_STOP on
begin;
set local statement_timeout = '30s';

-- Use a scratch database with the project migrations applied. Every fixture rolls back.
insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id::uuid, 'authenticated', 'authenticated', email, '{}', '{}', now(), now()
from (values
  ('a0000000-0000-4000-8000-000000000001', 'analytics-regular@example.com'),
  ('a0000000-0000-4000-8000-000000000002', 'analytics-curator@example.com'),
  ('a0000000-0000-4000-8000-000000000003', 'analytics-test@example.com'),
  ('a0000000-0000-4000-8000-000000000004', 'analytics-excluded@example.invalid')
) users(id, email);
insert into private.curator_roles values ('a0000000-0000-4000-8000-000000000002');
update private.user_profiles set is_test = true where user_id = 'a0000000-0000-4000-8000-000000000003';

do $$
declare
  fixture_city uuid;
  locality uuid;
  src uuid;
  item uuid;
  listing uuid;
  request uuid;
  boundary timestamptz := (private.kolkata_day(now()) - 1)::timestamp at time zone 'Asia/Kolkata';
  actor constant uuid := 'a0000000-0000-4000-8000-000000000002';
  original jsonb;
  synthetic uuid;
begin
  insert into private.cities (slug, name) values ('analytics-fixture', 'Analytics fixture') returning id into fixture_city;
  insert into private.localities (city_id, name) values (fixture_city, 'Analytics fixture') returning id into locality;
  insert into private.ingest_sources (city_id, kind, handle, label)
  values (fixture_city, 'portal_search', 'analytics_fixture', 'Analytics fixture') returning id into src;
  insert into private.ingest_items (source_id, external_id, stage, seen_at, flags) values
    (src, 'approved', 'queued', boundary, '{}') returning id into item;
  insert into private.listings (locality_id, title, category, source_kind, point, precision, state, first_seen_at, expires_at)
  values (locality, 'Analytics fixture listing', 'room', 'curated',
    extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326), 'approx_area',
    'published', boundary, now() + interval '1 day') returning id into listing;
  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, listing_id)
  values (actor, gen_random_uuid(), 'paste', '{}', 'approved', item, listing) returning id into request;
  update private.ingest_items set share_request_id = request where id = item;

  insert into private.ingest_items (source_id, external_id, stage, seen_at, flags) values
    (src, 'failed', 'failed', boundary - interval '1 second', '{}'),
    (src, 'review', 'queued', boundary, '{source_link_missing}'),
    (src, 'dismissed', 'queued', boundary, '{}');
  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, reviewed_at)
  select actor, gen_random_uuid(), 'paste', '{}', 'dismissed', id, boundary
  from private.ingest_items where source_id = src and external_id = 'dismissed';

  insert into private.ingest_sources (kind, handle, label)
  values ('portal_search', 'analytics_default_city', 'Analytics default city');
  if not exists (
    select 1 from private.ingest_sources source join private.cities c on c.id = source.city_id
    where source.handle = 'analytics_default_city' and c.slug = 'pune'
  ) then raise exception 'New ingest sources did not default to Pune'; end if;

  insert into private.chrome_push_inbox (source_handle, external_id, raw_text, platform, state, last_error, processed_at)
  values
    ('analytics_fixture', 'failed', 'Failed capture already recorded', 'facebook', 'failed',
      'Ingest pipeline rejected the extraction', boundary),
    ('analytics_fixture', 'failure after save', 'Capture failed after saving', 'facebook', 'failed', 'Final processing lease expired', boundary),
    ('analytics_fixture', 'drain failure', 'Unprocessed capture', 'facebook', 'failed', 'Final processing lease expired', boundary),
    ('analytics_fixture', 'pending capture', 'Awaiting processing', 'facebook', 'pending', null, null);
  insert into private.ingest_items (source_id, external_id, stage, seen_at, posted_at, flags) values
    (src, 'expired', 'queued', boundary - interval '31 days', boundary - interval '31 days', '{}'),
    (src, 'still flagged', 'queued', boundary, boundary, '{source_link_missing}'),
    (src, 'failure after save', 'skipped_prefilter', boundary, boundary, '{}');

  insert into private.listings (locality_id, title, category, source_kind, point, precision, state, first_seen_at, expires_at)
  values (locality, '[test] excluded', 'room', 'curated',
    extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326), 'approx_area',
    'published', boundary, now() + interval '1 day') returning id into synthetic;
  insert into private.listings (locality_id, title, category, source_kind, point, precision, state, first_seen_at)
  values (locality, 'Unknown historical removal', 'room', 'curated',
    extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326), 'approx_area', 'taken', boundary - interval '38 days');
  insert into private.analytics_events (event_type, path, session_id, user_id, created_at) values
    ('page_view', '/', 'analytics-fixture-session-a', null, boundary - interval '1 second'),
    ('listing_view', '/listing/' || listing, 'analytics-fixture-session-a', null, boundary),
    ('contact_click', '/listing/' || listing, 'analytics-fixture-session-b', null, boundary),
    ('page_view', '/', 'analytics-fixture-dev-session', null, boundary),
    ('page_view', '/curator/intake', 'analytics-fixture-dev-session', actor, boundary),
    ('page_view', '/Analytics', 'analytics-fixture-internal-session', null, boundary),
    ('page_view', '/Listing/' || synthetic, 'analytics-fixture-test-listing-session', null, boundary);
  insert into private.rentmeup_archive
    (source, external_id, city, canonical_url, title, raw_description, address, photo_urls, json_ld, first_seen_at)
  values ('rentmeup', '99999999991', 'bengaluru', 'https://rentmeup.in/rent-detail/99999999991',
    'Archived fixture', '', '{}', '{}', '{}', boundary);

  -- Recreate the initial backfill condition inside this rollback-only transaction.
  truncate private.analytics_daily, private.analytics_snapshot;

  -- Expiry precedes the recorded curator action, so the listing only exits once.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor)::text, true);
  update private.listings set expires_at = boundary + interval '1 second' where id = listing;
  update private.listings set state = 'unpublished' where id = listing;
  if (select removed_via from private.listings where id = listing) is distinct from 'curator' then
    raise exception 'Curator state change did not save removal metadata';
  end if;

  perform private.refresh_analytics();
  original := (select payload from private.analytics_snapshot where singleton);
  if not exists (select 1 from private.analytics_daily where metric = 'added'
    and city = 'analytics-fixture' and day = private.kolkata_day(boundary) - 38 and value = 1) then
    raise exception 'Initial refresh did not backfill the 40th day';
  end if;
  update private.listings set first_seen_at = boundary - interval '39 days'
    where locality_id = locality and state = 'taken';
  perform private.refresh_analytics();
  if original is distinct from (select payload from private.analytics_snapshot where singleton) then
    raise exception 'Repeating refresh changed snapshot counts';
  end if;
  if (select sum(value) from private.analytics_daily
    where metric = 'wasted' and city = 'analytics-fixture') is distinct from 2::bigint
  or (select sum(value) from private.analytics_daily
    where metric = 'failed' and city = 'analytics-fixture') is distinct from 3::bigint
  or (select value from private.analytics_daily
    where metric = 'failed' and city = 'analytics-fixture'
      and day = private.kolkata_day(boundary) - 1 and reason = 'failed') is distinct from 1
  or (select value from private.analytics_daily
    where metric = 'added' and city = 'analytics-fixture' and day = private.kolkata_day(boundary)) is distinct from 1
  or (select value from private.analytics_daily
    where metric = 'removed' and city = 'analytics-fixture'
      and day = private.kolkata_day(boundary) and reason = 'expired') is distinct from 1
  or not (original->'breakdown' @> '[
    ["review","direct","analytics-fixture","source_link_missing",2],
    ["review","direct","analytics-fixture","capture_pending",1],
    ["ingest_published","direct","analytics-fixture","",1],
    ["date_unknown_removals","direct","analytics-fixture","",1],
    ["archived","rentmeup","bengaluru","",1]
  ]'::jsonb)
  or (original#>>'{period_sessions,7d}')::integer is distinct from 2
  or (select sum(value) from private.analytics_daily where metric = 'traffic' and reason = 'sessions') is distinct from 3::bigint
  or (original#>>'{totals,signups}')::integer is distinct from 2
  or (original->>'live_now')::integer is distinct from 0 then
    raise exception 'Kolkata boundary, approved listing, removal, dismissal, or in-review rollup is incorrect';
  end if;

  -- The default refresh deletes a recent bucket that disappeared and keeps older rows.
  update private.ingest_items set raw_text = '[TEST]' where source_id = src and external_id = 'dismissed';
  perform private.refresh_analytics();
  if exists (select 1 from private.analytics_daily where city = 'analytics-fixture'
    and metric = 'wasted' and reason = 'dismissed')
    or not exists (select 1 from private.analytics_daily where city = 'analytics-fixture'
    and metric = 'added' and day = private.kolkata_day(boundary) - 38) then
    raise exception 'The three-day refresh did not remove stale recent buckets or preserve historical rows';
  end if;

  perform private.refresh_analytics(42);
  if not exists (select 1 from private.analytics_daily where city = 'analytics-fixture'
    and metric = 'added' and day = private.kolkata_day(boundary) - 39)
    or exists (select 1 from private.analytics_daily where city = 'analytics-fixture'
    and metric = 'added' and day = private.kolkata_day(boundary) - 38) then
    raise exception 'Explicit day window did not rebuild the changed historical bucket';
  end if;
end
$$;

set local role anon;
do $$
begin
  begin
    perform public.dev_analytics();
    raise exception 'Anonymous analytics request succeeded';
  exception when insufficient_privilege then null;
  end;
end
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001"}', true);
do $$
begin
  begin
    perform public.dev_analytics();
    raise exception 'Regular-user analytics request succeeded';
  exception when insufficient_privilege then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
  begin
    perform public.dev_refresh_analytics();
    raise exception 'Regular user refreshed analytics';
  exception when sqlstate '42501' then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
  begin
    perform public.dev_refresh_channel_roi();
    raise exception 'Regular user refreshed Channel ROI';
  exception when sqlstate '42501' then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
end
$$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002"}', true);
do $$
declare
  start_time timestamptz := clock_timestamp();
begin
  if public.dev_analytics()->'daily' is null then raise exception 'Curator did not receive a snapshot'; end if;
  raise notice 'Curator snapshot RPC latency % ms', round(extract(epoch from clock_timestamp() - start_time) * 1000, 3);
  if clock_timestamp() - start_time >= interval '100 milliseconds' then
    raise exception 'Single snapshot lookup took 100ms or more';
  end if;
  begin
    perform 1 from private.analytics_snapshot;
    raise exception 'Dev can read the snapshot table directly';
  exception when insufficient_privilege then null;
  end;
end
$$;

select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000003"}', true);
do $$
begin
  if public.dev_analytics()->'generated_at' is null then raise exception 'is_test dev did not receive a snapshot'; end if;
end
$$;
reset role;

do $$
begin
  if exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) as api(role_name)
    cross join unnest(array['private.analytics_daily', 'private.analytics_snapshot']) as rel(table_name)
    where has_table_privilege(api.role_name, rel.table_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  ) then raise exception 'An API role has direct analytics table privileges'; end if;
end
$$;

-- Refresh from empty snapshots as the authenticated test developer.
delete from private.analytics_snapshot;
delete from private.channel_roi_snapshot;
set local role authenticated;
do $$
declare
  result jsonb;
begin
  result := public.dev_refresh_analytics();
  if result->>'generated_at' is null or result is distinct from public.dev_analytics()
    or public.dev_channel_roi()->>'generated_at' is not null then
    raise exception 'Analytics refresh must update only analytics';
  end if;
  result := public.dev_refresh_channel_roi();
  if result->>'generated_at' is null or result is distinct from public.dev_channel_roi() then
    raise exception 'Channel ROI refresh did not return the new snapshot';
  end if;
end
$$;
rollback;
