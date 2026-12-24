\set ON_ERROR_STOP on
begin;
set local statement_timeout = '30s';
\timing on

do $$
declare
  actor constant uuid := 'b0000000-0000-4000-8000-000000000001';
  city_id uuid;
  locality_id uuid;
  fb uuid := public.ingest_chrome_source('fb_chrome_pune');
  reddit uuid := public.ingest_chrome_source('PuneClassifieds');
  wa uuid := public.ingest_chrome_source('wa_channel_pune');
  captured timestamptz := (private.kolkata_day(now()) - 1)::timestamp at time zone 'Asia/Kolkata';
  snapshot jsonb;
  main jsonb;
  result jsonb;
  healed jsonb;
begin
  if private.capture_channel_key('facebook', 'https://m.facebook.com/GROUPS/Housing/posts/1') is distinct from 'housing'
    or private.capture_channel_key('reddit', 'https://old.reddit.com/r/PuneClassifieds/comments/abc') is distinct from 'puneclassifieds'
    or private.capture_channel_key('wa_channel', 'https://whatsapp.com/channel/MiXeD/1') is distinct from 'MiXeD'
    or private.capture_channel_key('facebook', 'https://example.invalid/groups/Housing') is not null
    or exists (select 1 from unnest(array['feed','discover','joins','search','notifications','create']) as reserved(key)
      where private.capture_channel_key('facebook', 'https://www.facebook.com/groups/' || upper(key) || '/posts/1') is not null)
  then raise exception 'Channel key normalization failed'; end if;

  insert into auth.users (id, email, aud, role, created_at) values
    (actor, 'roi-curator@example.com', 'authenticated', 'authenticated', now()),
    ('b0000000-0000-4000-8000-000000000002', 'roi-regular@example.com', 'authenticated', 'authenticated', now());
  insert into private.curator_roles (user_id) values (actor);
  insert into private.cities (slug, name) values ('roi-fixture', 'ROI fixture') returning id into city_id;
  insert into private.localities (city_id, name) values (city_id, 'ROI fixture') returning id into locality_id;
  update private.ingest_sources s set city_id = (select id from private.cities where slug = 'roi-fixture') where s.id in (fb, reddit, wa);

  result := public.enqueue_chrome_push_batch(jsonb_build_array(
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8001','raw_text','Linkless before heal',
      'channel_key','OldHousing','channel_label',' Housing group ','seen_at',captured, 'photos',jsonb_build_array('fixture-photo')),
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8002','raw_text','Linkless with no metadata','seen_at',captured),
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8003','raw_text','Reserved key',
      'channel_key','Feed','channel_label','Ignore','seen_at',captured)
  ), '{}'::jsonb);
  if result is distinct from '{"enqueued":3,"duplicate":0}'::jsonb then raise exception 'Initial enqueue mismatch: %', result; end if;
  if exists (select 1 from private.chrome_push_inbox where external_id in ('8002','8003') and channel_key is not null)
  then raise exception 'Linkless or reserved row got an inferred group'; end if;
  result := public.enqueue_chrome_push_batch(jsonb_build_array(
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8001','raw_text','Healed',
      'canonical_url','https://www.facebook.com/posts/8001','channel_label','','seen_at',captured),
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8001','raw_text','Duplicate metadata',
      'channel_key','oldhousing','channel_label','   '),
    jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune','external_id','8004','raw_text','Alias',
      'canonical_url','https://www.facebook.com/groups/NewHousing/posts/8004','channel_key','ignored','channel_label','New housing','seen_at',captured)
  ), '{}'::jsonb);
  if result is distinct from '{"enqueued":2,"duplicate":1}'::jsonb
    or (select channel_key from private.chrome_push_inbox where external_id = '8001') is distinct from 'oldhousing'
    or (select label from private.capture_channels where platform='facebook' and channel_key='oldhousing') is distinct from 'Housing group'
    or (select channel_key from private.chrome_push_inbox where external_id = '8004') is distinct from 'newhousing'
  then raise exception 'Heal, URL precedence or nonblank label failed: %', result; end if;
  update private.capture_channels set alias_of = 'oldhousing' where platform = 'facebook' and channel_key = 'newhousing';
  update private.chrome_push_inbox set state = 'done' where external_id in ('8002','8003','8004');

  insert into private.ingest_items (source_id, external_id, canonical_url, stage, seen_at, flags, raw_text)
  select fb, tag, case when link then 'https://www.facebook.com/groups/OldHousing/posts/' || post else null end,
    stage, captured - days * interval '1 day', flags, raw_text
  from (values
    ('dupe', '101', true, 'duplicate', 0, array[]::text[], 'Duplicate source post'),
    ('skip', '102', true, 'skipped_prefilter', 0, '{}', 'Skipped'),
    ('intent', '103', true, 'rejected_intent', 0, '{}', 'Rejected'),
    ('failed-with-item', '104', true, 'failed', 0, '{}', 'Extraction failed'),
    ('incomplete', '105', true, 'extracted', 0, '{}', 'Incomplete'),
    ('expired', '106', true, 'queued', 29, '{}', 'Expired'),
    ('other', '107', true, 'withdrawn', 0, '{}', 'Other'),
    ('pending', '108', true, 'queued', 0, '{}', 'Pending without a request'),
    ('flagged', '109', true, 'queued', 0, '{broker}', 'Flagged'),
    ('missing', '110', true, 'extracted', 0, '{source_link_missing}', 'Missing source link flag'),
    ('held', '111', true, 'queued', 0, '{source_link_missing}', 'Held'),
    ('hold-expired', '112', true, 'queued', 8, '{source_link_missing}', 'Expired hold'),
    ('dismissed', '113', true, 'queued', 0, '{}', 'Dismissed'),
    ('published-stage', '114', true, 'published', 0, '{}', 'Predates inbox'),
    ('approved-live', '115', true, 'queued', 0, '{}', 'Live listing'),
    ('revoked', '116', true, 'queued', 0, '{}', 'Expired listing'),
    ('8002', '117', false, 'queued', 0, '{}', 'Historically linkless'),
    ('8004', '8004', true, 'queued', 0, '{}', 'Canonical uses an alias'),
    ('synth', '118', true, 'failed', 0, '{}', '[test] synthetic text'),
    ('synth-preview', '119', true, 'queued', 0, '{}', 'Synthetic preview')
  ) fixture(tag, post, link, stage, days, flags, raw_text);
  update private.ingest_items set canonical_url = 'https://www.facebook.com/groups/NewHousing/posts/8004' where source_id = fb and external_id = '8004';

  -- The healed ingest item keeps its original capture timestamp and can have a different external ID.
  insert into private.ingest_items (source_id, external_id, canonical_url, stage, seen_at, raw_text) values
    (fb, 'capture:original', 'https://www.facebook.com/posts/8001', 'published', captured, 'Healed with original identity'),
    (reddit, 'no-url', null, 'published', captured, 'Reddit fallback'),
    (wa, 'MiXeD:17', 'https://whatsapp.com/channel/MiXeD/17', 'published', captured, 'WhatsApp post');

  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, reviewed_at)
  select actor, gen_random_uuid(), 'paste', f.preview, f.state, i.id,
    case when f.state in ('dismissed', 'needs_changes') then captured end
  from private.ingest_items i join (values
    ('held', 'held', '{}'::jsonb), ('hold-expired', 'held', '{}'), ('dismissed', 'dismissed', '{}'),
    ('synth-preview', 'pending', '{"title":"[test] synthetic title"}')
  ) f(tag, state, preview) on f.tag = i.external_id where i.source_id = fb;

  with listings as (
    insert into private.listings (locality_id, title, category, source_kind, point, precision, state, first_seen_at, expires_at)
    select locality_id, f.title, 'room', 'curated',
      extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326), 'approx_area', 'published', captured, f.expires
    from (values ('Live ROI fixture', now() + interval '1 day'), ('Expired ROI fixture', now() - interval '1 hour')) f(title,expires)
    returning id, title
  )
  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, listing_id, reviewed_at)
  select actor, gen_random_uuid(), 'paste', '{}', case when l.title like 'Live%' then 'approved' else 'revoked' end,
    i.id, l.id, captured
  from listings l join private.ingest_items i on i.source_id=fb
    and i.external_id = case when l.title like 'Live%' then 'approved-live' else 'revoked' end;

  insert into private.chrome_push_inbox (source_handle, platform, external_id, raw_text, canonical_url, state, seen_at, last_error)
  select 'fb_chrome_pune','facebook',tag,body,'https://www.facebook.com/groups/oldhousing/posts/' || post,state,captured,
    case when state='failed' then 'Final processing lease expired' end
  from (values ('failed-with-item','104','failed','Failed with an item'), ('failed-only','120','failed','Failed without an item'),
    ('pending-only','121','pending','Pending inbox'), ('processing-only','122','processing','Processing inbox'),
    ('synth-inbox','123','failed','[test] synthetic inbox')) f(tag,post,state,body);

  perform private.refresh_channel_roi();
  perform private.refresh_analytics();
  select payload into snapshot from private.channel_roi_snapshot;
  select to_jsonb(r) into main
  from jsonb_to_recordset(snapshot->'rows') r(day date, platform text, channel_key text, city text,
    scanned int, explore int, live_now int, needs_review int, processing int, wasted int, failed int, other int, duplicate int,
    linkless int, with_photos int, photo_eligible int, last_captured_at timestamptz, waste_reasons jsonb)
  where platform='facebook' and channel_key='oldhousing' and city='roi-fixture' and day=private.kolkata_day(captured);
  if not coalesce(main @> '{
      "scanned":19,"explore":4,"live_now":1,"needs_review":5,"processing":2,"wasted":5,"failed":2,"other":1,
      "duplicate":1,"linkless":0,"with_photos":1,"photo_eligible":6,
      "waste_reasons":{"duplicate":1,"skipped_prefilter":1,"rejected_intent":1,"incomplete":1,"dismissed":1}
    }', false) then raise exception 'Main cohort counts mismatch: %', main; end if;
  if exists (select 1 from jsonb_to_recordset(snapshot->'rows') row(scanned int, explore int, needs_review int, processing int, wasted int, failed int, other int)
    where scanned <> explore + needs_review + processing + wasted + failed + other)
    or not (snapshot->'channels' @> '[{"platform":"facebook","channel_key":"oldhousing","label":"Housing group"}]')
    or snapshot->'channels' @> '[{"platform":"facebook","channel_key":"newhousing"}]'
    or not (snapshot->'rows' @> '[
      {"platform":"facebook","channel_key":"__unattributed__","scanned":1,"linkless":1,"needs_review":1},
      {"channel_key":"oldhousing","waste_reasons":{"expired_before_publish":1}},
      {"channel_key":"oldhousing","waste_reasons":{"source_link_hold_expired":1}},
      {"platform":"reddit","channel_key":"puneclassifieds","explore":1},
      {"platform":"wa_channel","channel_key":"MiXeD","explore":1}
    ]')
  then raise exception 'Partition, alias, most recent status, or fallback mismatch: %', snapshot; end if;

  -- Compare outcome totals across the two snapshots despite their different date attribution.
  select jsonb_build_object('published', sum(explore), 'wasted', sum(wasted), 'failed', sum(failed), 'review', sum(needs_review), 'processing', sum(processing))
  into healed from jsonb_to_recordset(snapshot->'rows') r(city text, platform text, explore int, wasted int, failed int, needs_review int, processing int)
  where city='roi-fixture' and platform='facebook';
  if healed is distinct from (select jsonb_build_object(
      'published', sum(facts.value) filter (where metric='ingest_published'),
      'wasted', sum(facts.value) filter (where metric='wasted'),
      'failed', sum(facts.value) filter (where metric='failed'),
      'review', sum(facts.value) filter (where metric='hold' or (metric='review' and reason <> 'capture_pending')),
      'processing', sum(facts.value) filter (where metric='review' and reason='capture_pending') - 1)
    from jsonb_array_elements((select payload->'breakdown' from private.analytics_snapshot)) row,
    lateral (select row->>0 as metric, row->>3 as reason, (row->>4)::int as value) facts
    where row->>1='facebook' and row->>2='roi-fixture')
  then raise exception 'Analytics outcome parity mismatch: %', healed; end if;

  if exists (
    select 1 from unnest(array['anon','authenticated','service_role']) roles(name)
    cross join unnest(array['private.capture_channels','private.channel_roi_snapshot']) tables(name)
    where has_table_privilege(roles.name, tables.name, 'select,insert,update,delete')
  ) then raise exception 'An API role has direct access to a private ROI table'; end if;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  update private.ingest_sources set city_id = (select id from private.cities where slug = 'pune')
  where id in (fb, reddit, wa);
end
$$;

do $city_portals$
declare
  portal_city text;
  handles text[];
  claims jsonb;
  claim jsonb;
  item uuid;
  request_id uuid;
  area uuid;
  actor uuid := current_setting('request.jwt.claim.sub')::uuid;
  handle text;
  url text;
  posted timestamptz;
  flags text[];
begin
  foreach portal_city in array array['hyderabad', 'mumbai', 'chennai', 'delhi_ncr'] loop
    handles := array['nobroker_' || portal_city, 'nobroker_pg_' || portal_city, 'magicbricks_' || portal_city];
    if portal_city <> 'chennai' then handles := array_append(handles, 'nextflat_' || portal_city); end if;
    set local role service_role;
    claims := public.ingest_claim_sources(true, handles || array['fb_chrome_' || portal_city, 'wa_channel_' || portal_city, 'reddit_chrome_' || portal_city]);
    reset role;
    if jsonb_array_length(claims) <> cardinality(handles) or exists (
      select 1 from jsonb_array_elements(claims) as source
      where source->>'city' is distinct from portal_city or not (source->>'handle' = any(handles))
    ) then raise exception 'Unexpected % polling claims: %', portal_city, claims; end if;

    select l.id into strict area from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = portal_city and extensions.st_covers(c.bounds, l.representative_point) order by l.id limit 1;
    for claim in select value from jsonb_array_elements(claims) loop
      handle := claim->>'handle';
      if handle = 'magicbricks_' || portal_city then continue; end if;
      url := case when handle = 'nextflat_' || portal_city then 'https://nextflat.in/listing/' || portal_city || '-fixture'
        else 'https://www.nobroker.in/property/' || handle || '-for-rs-15000/fixture/detail' end;
      posted := case when handle = 'nextflat_' || portal_city then now() - interval '1 day' end;
      flags := case when posted is null then array['removed_candidate', 'date_estimated'] else '{}'::text[] end;
      insert into private.ingest_items (source_id, run_id, external_id, canonical_url, posted_at, stage, flags, locality_id, raw_text)
      values ((claim->>'source_id')::uuid, (claim->>'run_id')::uuid, handle, url, posted,
        'queued', flags, area, 'Rental portal fixture for ' || handle) returning id into item;
      insert into private.share_requests (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags)
      values (actor, gen_random_uuid(), 'pending', 'paste', item, jsonb_build_object('source_url', url, 'charges', '[]'::jsonb), flags)
      returning id into request_id;
      update private.ingest_items set share_request_id = request_id where id = item;

      set local role service_role;
      if not public.ingest_pending_rechecks(handle, null) @> jsonb_build_array(jsonb_build_object(
        'id', item, 'review_removal', posted is null, 'date_from_connector', posted is not null))
      then raise exception 'Unexpected recheck candidates for %', handle; end if;
      if posted is null then
        if public.ingest_clear_nobroker_removal(item, url || '/changed')
          or not public.ingest_clear_nobroker_removal(item, url)
        then raise exception 'NoBroker recheck did not enforce the source URL for %', handle; end if;
      end if;
      reset role;
      if posted is null and not exists (select 1 from private.share_requests request join private.ingest_items ingest
        on ingest.id = request.ingest_item_id where request.id = request_id and request.state = 'pending'
          and request.flags = array['date_estimated'] and ingest.flags = array['date_estimated'])
      then raise exception 'NoBroker recheck altered unrelated state for %', handle; end if;
    end loop;
  end loop;
  raise notice 'Portal claims and removal/date rechecks passed for Hyderabad and the expansion cities';
end
$city_portals$;

do $capture_city$
declare
  fixture record;
  source uuid;
  area private.localities;
  post_time timestamptz := now() - interval '1 day';
  permalink text;
  capture jsonb;
  claimed private.chrome_push_inbox;
  preview jsonb;
  saved jsonb;
  listing jsonb;
  snapshot jsonb;
  expected jsonb := '[]';
  recoveries jsonb := '[]';
  recovery jsonb;
begin
  for fixture in
    select slug as city, prefix || slug as handle, platform,
      case when platform = 'wa_channel' then 'W' else 'r' end || id || 'listing' as channel_key,
      case platform when 'facebook' then (920000 + id)::text when 'reddit' then 'roilisting' || id
        else 'W' || id || 'listing:23' end as post_id,
      case when platform = 'wa_channel' then 'W' else 'r' end || id || 'pending' as other_channel_key,
      case platform when 'facebook' then (930000 + id)::text when 'reddit' then 'roipending' || id
        else 'W' || id || 'pending:24' end as other_post_id
    from unnest(array['pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr']) with ordinality c(slug, id)
    cross join (values ('facebook', 'fb_chrome_'), ('reddit', 'reddit_chrome_'), ('wa_channel', 'wa_channel_')) p(platform, prefix)
  loop
    set local role service_role;
    source := public.ingest_chrome_source(fixture.handle);
    reset role;
    if not exists (select 1 from private.ingest_sources s join private.cities c on c.id = s.city_id
      where s.id = source and not s.enabled and c.slug = fixture.city
        and s.kind = case when fixture.platform = 'wa_channel' then 'wa_export' else 'chrome_push' end)
    then raise exception 'Incorrect capture source for %', fixture.handle; end if;

    select l.* into strict area from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = fixture.city and extensions.st_covers(c.bounds, l.representative_point) order by l.id limit 1;
    permalink := case fixture.platform
      when 'reddit' then 'https://www.reddit.com/r/' || fixture.channel_key || '/comments/' || fixture.post_id
      when 'facebook' then 'https://www.facebook.com/groups/' || fixture.channel_key || '/posts/' || fixture.post_id
      when 'wa_channel' then 'https://whatsapp.com/channel/' || fixture.channel_key || '/' || split_part(fixture.post_id, ':', 2)
    end;
    capture := jsonb_build_object('source_handle', fixture.handle, 'platform', fixture.platform,
      'external_id', fixture.post_id, 'canonical_url', permalink, 'raw_text', 'Rental capture ' || fixture.post_id,
      'posted_at', post_time, 'photos', jsonb_build_array('https://i.redd.it/room.jpg'));
    set local role service_role;
    if public.enqueue_chrome_push_batch(jsonb_build_array(capture)) is distinct from '{"enqueued":1,"duplicate":0}'::jsonb
    then raise exception 'Capture inbox enqueue failed for %', fixture.city; end if;
    if public.enqueue_chrome_push_batch(jsonb_build_array(capture)) is distinct from '{"enqueued":0,"duplicate":1}'::jsonb
    then raise exception 'Capture inbox deduplication failed for %', fixture.city; end if;

    reset role;
    -- Prioritize this fixture over the earlier Facebook test rows.
    update private.chrome_push_inbox set created_at = now() - interval '1 hour'
    where source_handle = fixture.handle and external_id = fixture.post_id;
    select * into strict claimed from public.claim_chrome_push_batch(1);
    if claimed.source_handle <> fixture.handle or claimed.channel_key is distinct from fixture.channel_key
      or claimed.external_id <> fixture.post_id or claimed.canonical_url is distinct from permalink
    then raise exception 'Incorrect claimed capture for %', fixture.handle; end if;

    preview := jsonb_build_object('title', 'Rental in ' || area.name, 'locality_id', area.id,
      'category', 'flat', 'rent_basis', 'flat', 'precision', 'approx_area', 'source_url', permalink,
      'point', jsonb_build_array(extensions.st_x(area.representative_point), extensions.st_y(area.representative_point)),
      'posted_on', private.kolkata_day(post_time),
      'charges', jsonb_build_array(jsonb_build_object('type', 'rent', 'state', 'amount', 'due', 'monthly', 'amount_inr', 22000,
        'multiplier_months', null, 'multiplier_basis', null, 'first_payment_at_signing', null)));
    set local role service_role;
    saved := public.ingest_save_item(jsonb_build_object('source_id', source,
      'external_id', claimed.external_id, 'canonical_url', claimed.canonical_url, 'posted_at', claimed.posted_at,
      'raw_text', claimed.raw_text, 'stage', 'queued', 'locality_id', area.id, 'would_auto_publish', true, 'preview', preview));
    listing := public.ingest_auto_publish((saved->>'id')::uuid);
    if not public.finish_chrome_push_item(claimed.id, 'done', null, claimed.attempts, claimed.claimed_at)
    then raise exception 'Capture completion failed for %', fixture.handle; end if;
    reset role;
    if not exists (select 1 from private.listings where id = (listing->>'listing_id')::uuid and state = 'published')
    then raise exception 'Capture publication failed for %: %, %', fixture.handle, saved, listing; end if;

    saved := public.ingest_check_item(source, fixture.post_id, permalink, null, null, '{}');
    if saved->>'reason' is distinct from 'external_id' or saved->>'link_heal' is not null
    then raise exception 'Incorrect capture ingest duplicate outcome: %', saved; end if;

    -- Leave a separate channel in the inbox to verify city and channel attribution before ingestion.
    perform public.enqueue_chrome_push_batch(jsonb_build_array(capture || jsonb_build_object(
      'external_id', fixture.other_post_id, 'canonical_url', null, 'channel_key', fixture.other_channel_key)));
    expected := expected || jsonb_build_array(
      jsonb_build_object('city', fixture.city, 'platform', fixture.platform, 'channel_key', fixture.channel_key,
        'scanned', 1, 'explore', 1, 'live_now', 1, 'with_photos', 1));
    if fixture.platform in ('facebook', 'reddit') then
      perform public.enqueue_chrome_push_batch(jsonb_build_array(capture || jsonb_build_object(
        'external_id', fixture.other_post_id || 'held', 'canonical_url', null, 'channel_key', fixture.other_channel_key)));
      set local role service_role;
      saved := public.ingest_save_item(jsonb_build_object('source_id', source,
        'external_id', fixture.other_post_id || 'held', 'raw_text', 'Linkless rental capture', 'posted_at', post_time,
        'stage', 'queued', 'locality_id', area.id, 'preview', preview - 'source_url'));
      reset role;
      if not exists (select 1 from private.share_requests where id = (saved->>'share_request_id')::uuid
        and state = 'held' and reason = 'source_link_missing')
      then raise exception 'Linkless capture was not held for %: %', fixture.handle, saved; end if;
      if fixture.platform = 'facebook' then
        permalink := 'https://www.facebook.com/groups/' || fixture.other_channel_key || '/posts/' || fixture.other_post_id;
        listing := public.ingest_check_item(source, fixture.other_post_id || 'held', permalink, null, null, '{}');
        if listing->'link_heal'->>'id' is distinct from saved->>'id'
        then raise exception 'Facebook hold could not be recovered for %: %', fixture.handle, listing; end if;
        recoveries := recoveries || jsonb_build_array(jsonb_build_object(
          'source_id', source, 'existing_id', saved->>'id', 'canonical_url', permalink,
          'external_id', fixture.other_post_id || 'held', 'would_auto_publish', true));
      end if;
      expected := expected || jsonb_build_array(
        jsonb_build_object('city', fixture.city, 'platform', fixture.platform, 'channel_key', fixture.other_channel_key,
          'scanned', 2, 'processing', 1, 'needs_review', 1));
    end if;
  end loop;

  perform private.refresh_channel_roi();
  select payload into snapshot from private.channel_roi_snapshot where singleton;
  if not (snapshot->'rows' @> expected) then
    raise exception 'Incorrect capture city or channel ROI outcomes: %',
      (select jsonb_agg(row) from jsonb_array_elements(snapshot->'rows') row where row->>'channel_key' ~ '^[rW][1-6](listing|pending)$');
  end if;
  for recovery in select value from jsonb_array_elements(recoveries) loop
    set local role service_role;
    saved := public.ingest_heal_chrome_link(recovery);
    reset role;
    if saved->>'stage' is distinct from 'published'
    then raise exception 'Facebook recovery did not publish: %, %', recovery, saved; end if;
  end loop;
  raise notice 'All six cities passed capture routing, publication, linkless holds, Facebook recovery and Channel ROI';
end
$capture_city$;

set local role authenticated;
do $$
declare result jsonb;
begin
  result := public.dev_channel_roi();
  if (select array_agg(key order by key) from jsonb_object_keys(result) key) <> array['channels','generated_at','rows']
    or result::text ~ '"(id|external_id|raw_text|canonical_url|source_url|author|author_hash)"[[:space:]]*:'
    or result::text like '%https://%'
  then raise exception 'Unexpected RPC output: %', result; end if;
end
$$;
select jsonb_array_length(public.dev_channel_roi()->'rows') as rpc_rows;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', true);
do $$ begin
  perform public.dev_channel_roi();
  raise exception 'Regular authenticated user can read ROI';
exception when insufficient_privilege then
  if sqlerrm <> 'Dev access required' then raise; end if;
end $$;
reset role;

set local role anon;
do $$ begin
  perform public.dev_channel_roi();
  raise exception 'Anon can read ROI';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role service_role;
do $$ begin
  perform public.dev_channel_roi();
  raise exception 'Service role can read ROI';
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;
