\set ON_ERROR_STOP on
begin;

do $$
begin
  if (select count(*) from private.cities) <> 6 or exists (
    select 1 from private.localities l
    cross join lateral unnest(array_prepend(l.name, l.aliases)) labels(label)
    where private.ingest_normalize_place(label) <> ''
    group by private.ingest_normalize_place(label) having count(distinct l.city_id) > 1
  ) then raise exception 'Expected six cities and zero normalized cross-city collisions'; end if;

  if exists (
    select 1 from (values ('mumbai', 'Kandivali East', 'Kandiwali East'), ('chennai', 'T Nagar', 'tnagar'),
      ('pune', 'Shukrawar Peth', 'Shukrwar Peth'), ('pune', 'Hadapsar', 'Hadpsar')) expected(city, locality, alias)
    where (select count(*) from private.localities l join private.cities c on c.id = l.city_id
      cross join lateral unnest(l.aliases) label
      where c.slug = expected.city and l.name = expected.locality and label = expected.alias) <> 1
  ) or exists (
    select 1 from private.localities where name = 'Kandivali West' and 'Kandiwali East' = any(aliases)
  ) then raise exception 'Curated alias missing, duplicated or assigned to the wrong locality'; end if;
  raise notice 'Four curated aliases appear once and no locality labels collide across six cities';
end;
$$;

do $$
declare
  city uuid := (select id from private.cities where slug = 'pune');
  kharadi private.localities := (select l from private.localities l where l.city_id = city and l.name = 'Kharadi');
  baner private.localities := (select l from private.localities l where l.city_id = city and l.name = 'Baner');
  probe extensions.geometry := extensions.st_setsrid(extensions.st_makepoint(73.944, 18.553), 4326);
  far_point extensions.geometry := extensions.st_setsrid(extensions.st_makepoint(74.155, 18.355), 4326);
  nearest uuid;
  result jsonb;
begin
  insert into private.geocoded_societies (city_id, locality_id, name, norm_name, point, provider)
  values (city, kharadi.id, 'Fixture Emerald Society', 'fixture emerald', kharadi.representative_point, 'curator'),
    (city, kharadi.id, 'Fixture Ambiguous', 'fixture ambiguous', kharadi.representative_point, 'curator'),
    (city, baner.id, 'Fixture Ambiguous', 'fixture ambiguous', baner.representative_point, 'curator');

  if not (public.ingest_resolve_place_fallback('pune', '  Fixture EMERALD Society! ') @>
      jsonb_build_object('status', 'hit', 'source', 'society', 'locality_id', kharadi.id))
    or public.ingest_resolve_place_fallback('pune', 'Fixture Ambiguous')->>'status' is distinct from 'lookup'
    or public.ingest_resolve_place_fallback('mumbai', 'Fixture Emerald Society')->>'status' is distinct from 'lookup'
    then raise exception 'Society resolution failed or crossed an ambiguous locality/city'; end if;
  if not (public.ingest_resolve_place_fallback('pune', 'PCMC Metro Station') @> '{"status":"hit","source":"metro"}')
    or not (public.ingest_resolve_place_fallback('pune', 'EON IT Park') @>
      jsonb_build_object('status','hit','source','hub','locality_id',kharadi.id)) then
    raise exception 'Seeded metro/hub resolution failed';
  end if;
  delete from private.geocoded_societies where city_id = city and norm_name = 'fixture emerald';
  result := public.ingest_resolve_place_fallback('pune', 'fixture emerald society');
  if result->>'source' is distinct from 'society'
    or not exists (select 1 from private.locality_resolution_cache
      where city_id = city and norm_place = 'fixture emerald society' and hit_count = 2 and expires_at is null)
    then raise exception 'Permanent cache hit did not short-circuit the source catalog'; end if;

  select id into strict nearest from private.localities where city_id = city and representative_point is not null
  order by extensions.st_distance(representative_point::extensions.geography, probe::extensions.geography), id limit 1;
  result := public.ingest_cache_locality_resolution('pune', 'Fixture Geoapify', 73.944, 18.553);
  if not (result @> jsonb_build_object('status','hit','source','geoapify','locality_id',nearest,'lng',73.944,'lat',18.553))
    or nearest <> kharadi.id then raise exception 'Geoapify hit did not preserve the point and snap to the nearest locality'; end if;
  if exists (select 1 from private.localities where city_id = city
      and extensions.st_dwithin(representative_point::extensions.geography, far_point::extensions.geography, 3000))
    or not (select extensions.st_covers(bounds, far_point) from private.cities where id = city)
    then raise exception 'Out-of-range fixture must be within Pune and beyond 3 km from every locality'; end if;
  if public.ingest_cache_locality_resolution('pune', 'Fixture Too Far', 74.155, 18.355)->>'status' is distinct from 'miss'
    or public.ingest_cache_locality_resolution('pune', 'Fixture Pakistan', 74.3587, 31.5204)->>'status' is distinct from 'miss'
    or public.ingest_cache_locality_resolution('pune', 'Fixture Missing')->>'status' is distinct from 'miss'
    or public.ingest_resolve_place_fallback('pune', 'Fixture Pakistan')->>'status' is distinct from 'miss'
    then raise exception 'Out-of-bounds, distance or absent points did not cache misses'; end if;
  if not exists (select 1 from private.locality_resolution_cache where city_id = city and norm_place = 'fixture pakistan'
    and source = 'miss' and hit_count = 2 and expires_at = now() + interval '30 days') then
    raise exception 'Miss was not reused with the expected expiration and counter';
  end if;
  update private.locality_resolution_cache set expires_at = now() - interval '1 second'
    where city_id = city and norm_place = 'fixture pakistan';
  if public.ingest_resolve_place_fallback('pune', 'Fixture Pakistan')->>'status' is distinct from 'lookup'
    or not (public.ingest_cache_locality_resolution('pune', 'Fixture Pakistan', 73.944, 18.553) @> '{"status":"hit"}')
    then raise exception 'Expired misses did not permit a new lookup and replacement'; end if;
  if public.ingest_cache_locality_resolution('pune', 'Fixture Geoapify')->>'status' is distinct from 'hit'
    then raise exception 'A concurrent miss must not overwrite a committed hit'; end if;
  raise notice 'Society ambiguity, city isolation, metro/hub snaps, Geoapify coordinates, cache reuse, 3 km and bounds passed';
end;
$$;

do $$
declare
  source uuid := (select id from private.ingest_sources where handle = 'nobroker_pune');
  locality uuid := (select id from private.localities where name = 'Kharadi' and city_id =
    (select id from private.cities where slug = 'pune'));
  item_id constant uuid := 'e1240900-0000-4000-8000-000000000001';
  duplicate_id constant uuid := 'e1240900-0000-4000-8000-000000000002';
  curator constant uuid := 'e1240900-0000-4000-8000-000000000003';
  publish_id constant uuid := 'e1240900-0000-4000-8000-000000000004';
  prior_duplicate_id constant uuid := 'e1240900-0000-4000-8000-000000000005';
  post_url constant text := 'https://www.nobroker.in/property/rematch-locality-fixture/detail';
  publish_url constant text := 'https://www.nobroker.in/property/rematch-publish-fixture/detail';
  run uuid;
  original_seen timestamptz := now() - interval '1 day';
  input jsonb;
  result jsonb;
begin
  insert into auth.users (id, email) values (curator, 'rematch-locality-fixture@example.invalid');
  insert into private.curator_roles (user_id) values (curator);
  insert into private.ingest_runs (source_id, status, finished_at) values (source, 'ok', now()) returning id into run;
  insert into private.ingest_items (id, source_id, external_id, canonical_url, stage, raw_text)
  values (prior_duplicate_id, source, 'rematch-prior-duplicate', post_url, 'duplicate', 'Room for rent 12000');
  if public.ingest_check_item(source, 'rematch-new-capture', post_url, null, null, '{}')->>'reason'
    is distinct from 'canonical_url'
    then raise exception 'Live ingest must still deduplicate a URL seen only on a duplicate row'; end if;
  insert into private.ingest_items (id, source_id, run_id, external_id, canonical_url, stage, raw_text, norm_text, text_hash,
    phone_hashes, flags, posted_at, seen_at, usage, extraction)
  values (item_id, source, run, 'rematch-locality-fixture', post_url, 'extracted', 'Room for rent 12000', 'room for rent 12000',
    'rematch-locality-fixture-hash', array['rematch-fixture-phone'], array['locality_unmatched', 'intent_overridden'],
    original_seen, original_seen, '{"total_tokens":123}', '{"post_intent":"rent_offer","locality":"Fixture Landmark"}');
  if public.ingest_check_unmatched_locality(item_id)->>'duplicate' is distinct from 'false'
    then raise exception 'A duplicate sibling blocked rematching the original canonical URL'; end if;
  if not (public.ingest_claim_unmatched_localities(50)->'items' @>
      jsonb_build_array(jsonb_build_object('id', item_id, 'city_slug', 'pune', 'run_id', run)))
    or public.ingest_claim_unmatched_localities(50, item_id)->'items' @> jsonb_build_array(jsonb_build_object('id', item_id))
    or public.ingest_check_unmatched_locality(item_id)->>'duplicate' is distinct from 'false'
    or public.ingest_check_unmatched_locality(item_id)->>'has_phone' is distinct from 'true'
    or public.ingest_check_item(source, 'rematch-locality-fixture', post_url, null, null, '{}')->>'reason' is distinct from 'external_id'
    then raise exception 'Backlog pagination or self-exclusion failed'; end if;

  input := jsonb_build_object('rematch_id', item_id, 'source_id', source, 'external_id', 'rematch-locality-fixture',
    'posted_at', original_seen, 'stage','queued', 'locality_id', locality, 'category', 'room', 'rent_inr', 12000,
    'precision', 'approx_area', 'point', '[73.944,18.553]'::jsonb, 'would_auto_publish', true, 'flags', '[]'::jsonb,
    'preview', jsonb_build_object('title','Room for rent in Kharadi','locality_id',locality,'category','room',
      'rent_basis','room','point','[73.944,18.553]'::jsonb,'precision','approx_area','source_url',post_url,
      'posted_on',private.kolkata_day(original_seen),'charges',jsonb_build_array(jsonb_build_object(
        'type','rent','state','amount','amount_inr',12000,'due','monthly',
        'multiplier_months',null,'multiplier_basis',null,'first_payment_at_signing',null))));
  result := public.ingest_save_item(input);
  if not (result @> jsonb_build_object('id',item_id,'stage','queued','rematch_applied',true)) then
    raise exception 'Rematch did not queue the original row: %', result;
  end if;
  if not exists (select 1 from private.ingest_items i join private.share_requests r on r.id = i.share_request_id
    where i.id = item_id and i.run_id = run and i.seen_at = original_seen and i.usage = '{"total_tokens":123}'
      and i.phone_hashes = array['rematch-fixture-phone'] and i.flags = array['intent_overridden']
      and i.locality_id = locality and i.precision = 'approx_area' and r.state = 'pending'
      and r.flags = array['intent_overridden'] and r.ingest_item_id = item_id)
    or (public.ingest_auto_publish(item_id)->>'state' = 'approved') is true
    or public.ingest_save_item(input)->>'rematch_applied' is distinct from 'false'
    then raise exception 'Rematch lost provenance, escaped a safety flag or rewrote a completed row'; end if;

  insert into private.ingest_items (id, source_id, external_id, canonical_url, stage, raw_text, flags)
  values (duplicate_id, source, 'rematch-duplicate', post_url, 'extracted', 'Room for rent 12000', array['locality_unmatched']);
  if public.ingest_check_unmatched_locality(duplicate_id)->>'reason' is distinct from 'canonical_url'
    or public.ingest_save_item(input || jsonb_build_object('rematch_id',duplicate_id,'external_id','rematch-duplicate'))->>'stage'
      is distinct from 'duplicate'
    or (select count(*) from private.share_requests where ingest_item_id in (item_id, duplicate_id)) <> 1
    then raise exception 'Rematch bypassed ordinary deduplication or created an extra queue row'; end if;

  insert into private.ingest_items (id, source_id, run_id, external_id, canonical_url, stage, raw_text, flags, posted_at)
  values (publish_id, source, run, 'rematch-publish', publish_url, 'extracted', 'Furnished room for rent 12000',
    array['locality_unmatched'], original_seen);
  result := public.ingest_save_item(input || jsonb_build_object('rematch_id',publish_id,'external_id','rematch-publish',
    'preview', input->'preview' || jsonb_build_object('source_url',publish_url)));
  if result->>'stage' is distinct from 'queued' or
    public.ingest_auto_publish(publish_id)->>'state' is distinct from 'approved'
    then raise exception 'A screened rematch did not publish through the normal RPC'; end if;
  raise notice 'Keyset pagination, canonical dedup, stored phone fingerprints, historical run, queue and publish gates passed';
end;
$$;

do $$
begin
  if has_function_privilege('anon', 'public.ingest_resolve_place_fallback(text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.ingest_claim_unmatched_localities(int,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.ingest_check_unmatched_locality(uuid)', 'execute')
    or has_table_privilege('service_role', 'private.locality_resolution_cache', 'select')
    or not has_function_privilege('gjh_ingest_writer','private.ingest_resolve_place_fallback(text,text)','execute')
    then raise exception 'Unexpected locality resolver grants'; end if;
  raise notice 'Restricted RPC and cache permissions passed';
end;
$$;

set local role service_role;
select public.ingest_claim_unmatched_localities(0);
select private.ingest_resolve_place_fallback('pune', 'EON IT Park')->>'source' as service_role_resolution;
reset role;
rollback;
