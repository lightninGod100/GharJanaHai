\set ON_ERROR_STOP on
begin;

do $test$
declare
  actor uuid := gen_random_uuid();
  fb_source uuid := public.ingest_chrome_source('fb_chrome_pune');
  area private.localities := (select l from private.localities l where name = 'Kharadi' limit 1);
  key_one text := 'capture:' || gen_random_uuid();
  key_two text := 'capture:' || gen_random_uuid();
  link_one text := 'https://www.facebook.com/groups/pune/posts/pfbid' || replace(gen_random_uuid()::text, '-', '');
  link_two text := 'https://www.facebook.com/groups/pune/posts/pfbid' || replace(gen_random_uuid()::text, '-', '');
  hash_one text := encode(sha256(convert_to(key_one, 'UTF8')), 'hex');
  hash_two text := encode(sha256(convert_to(key_two, 'UTF8')), 'hex');
  post_date timestamptz := now() - interval '2 days';
  payload jsonb;
  result jsonb;
  item uuid;
  request uuid;
  expired_item uuid;
  expired_request uuid;
  no_broker_source uuid := (select id from private.ingest_sources where handle = 'nobroker_pg_pune');
  no_broker_run uuid;
  no_broker_item uuid := gen_random_uuid();
  no_broker_request uuid := gen_random_uuid();
  no_broker_url constant text := 'https://www.nobroker.in/property/pg-fixture/detail';
begin
  insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  values (actor, 'link-hold-fixture@example.com', '{}', '{}');
  insert into private.curator_roles values (actor);

  payload := jsonb_build_object(
    'source_id', fb_source, 'external_id', key_one, 'text_hash', hash_one,
    'raw_text', 'Kharadi flat for rent. Rent 15000', 'seen_at', now(), 'posted_at', post_date,
    'stage', 'queued', 'flags', '["source_link_missing"]'::jsonb, 'chrome_link_heal', true,
    'locality_id', area.id, 'category', 'flat', 'rent_inr', 15000, 'precision', 'approx_area',
    'point', jsonb_build_array(73.94, 18.55),
    'preview', jsonb_build_object(
      'title', 'Link hold fixture in Kharadi', 'locality_id', area.id, 'category', 'flat', 'rent_basis', 'flat',
      'point', jsonb_build_array(73.94, 18.55),
      'precision', 'approx_area', 'source_url', null, 'posted_on', private.kolkata_day(post_date),
      'charges', '[{"type":"rent","state":"amount","due":"monthly","amount_inr":15000,"multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":false}]'::jsonb));

  perform private.validate_share_preview(payload->'preview');
  set local role service_role;
  result := public.ingest_save_item(payload);
  reset role;
  item := (result->>'id')::uuid;
  request := (result->>'share_request_id')::uuid;
  if result->>'held' is distinct from 'true' or not exists (
    select 1 from private.share_requests sr where sr.id = request and sr.state = 'held'
  ) then raise exception 'Facebook capture was not held: %', result; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  if public.list_curation_v2('{"platform":"facebook","show_test":true}')::text like '%' || request || '%'
  then raise exception 'Hold leaked into curator results'; end if;

  perform private.refresh_analytics();
  if not exists (select 1 from private.analytics_snapshot snapshot
    cross join lateral jsonb_array_elements(snapshot.payload->'breakdown') dim(row)
    where (snapshot.payload->>'awaiting_source_link')::int >= 1
      and dim.row->>0 = 'hold' and dim.row->>1 = 'facebook' and dim.row->>3 = 'awaiting_source_link')
  then raise exception 'Hold missing from analytics: %',
    (select snapshot.payload->'breakdown' from private.analytics_snapshot snapshot); end if;

  set local role service_role;
  result := public.ingest_check_item(fb_source, 'linked-one', link_one, hash_one, null, '{}');
  reset role;
  if result->'link_heal'->>'id' is distinct from item::text
    or result->'link_heal'->>'needs_rent_check' is distinct from 'true'
  then raise exception 'Held capture was not eligible for screened recovery: %', result; end if;

  set local role service_role;
  result := public.ingest_heal_chrome_link(jsonb_build_object(
    'source_id', fb_source, 'external_id', 'linked-one', 'canonical_url', link_one,
    'text_hash', hash_one, 'existing_id', item, 'would_auto_publish', true));
  reset role;
  if result->>'stage' is distinct from 'published' or not exists (
    select 1 from private.share_requests sr where sr.id = request and sr.state = 'approved'
      and sr.preview->>'source_url' = link_one and sr.reason is null
  ) then raise exception 'Verified link did not publish the original request: %', result; end if;

  result := public.ingest_save_item(payload || jsonb_build_object('external_id', key_two, 'text_hash', hash_two));
  expired_item := (result->>'id')::uuid;
  expired_request := (result->>'share_request_id')::uuid;
  update private.ingest_items set seen_at = now() - interval '7 days' where id = expired_item;
  result := public.ingest_check_item(fb_source, 'linked-two', link_two, hash_two, null, '{}');
  if result->'link_heal' is distinct from 'null'::jsonb
  then raise exception 'Hold eligible for recovery after deadline: %', result; end if;

  perform private.expire_facebook_link_holds();
  perform private.expire_facebook_link_holds();
  if not exists (select 1 from private.share_requests sr where sr.id = expired_request
    and sr.state = 'dismissed' and sr.reason = 'source_link_hold_expired' and sr.reviewed_at = now())
  then raise exception 'Hold was not dismissed at the seven-day deadline'; end if;

  insert into private.ingest_runs (source_id, status) values (no_broker_source, 'ok') returning id into no_broker_run;
  insert into private.ingest_items (id, source_id, run_id, external_id, canonical_url, seen_at, stage, flags, locality_id, raw_text)
  values (no_broker_item, no_broker_source, no_broker_run, 'test:' || no_broker_item, no_broker_url, now(),
    'queued', array['removed_candidate', 'date_estimated'], area.id, 'PG in Kharadi');
  insert into private.share_requests (id, owner_id, create_key, state, input_kind, ingest_item_id, preview, flags)
  values (no_broker_request, actor, gen_random_uuid(), 'pending', 'paste', no_broker_item,
    jsonb_build_object('source_url', no_broker_url, 'charges', '[]'::jsonb), array['removed_candidate', 'date_estimated']);
  update private.ingest_items set share_request_id = no_broker_request where id = no_broker_item;

  set local role service_role;
  result := public.ingest_pending_rechecks('nobroker_pg_pune', null);
  if not result @> jsonb_build_array(jsonb_build_object('id', no_broker_item, 'review_removal', true, 'posted_at', null))
  then raise exception 'Undated NoBroker listing did not qualify for source-only recheck'; end if;
  if public.ingest_clear_nobroker_removal(no_broker_item, no_broker_url || '/changed')
    or not public.ingest_clear_nobroker_removal(no_broker_item, no_broker_url)
  then raise exception 'NoBroker flag clear did not enforce the source URL'; end if;
  reset role;
  if not exists (select 1 from private.share_requests sr join private.ingest_items i on i.id = sr.ingest_item_id
    where sr.id = no_broker_request and sr.state = 'pending' and sr.listing_id is null and i.posted_at is null
      and sr.flags = array['date_estimated'] and i.flags = array['date_estimated'])
  then raise exception 'NoBroker source check changed unrelated curation state'; end if;

  if has_function_privilege('authenticated', 'public.ingest_clear_nobroker_removal(uuid,text)', 'execute')
    or has_function_privilege('service_role', 'private.expire_facebook_link_holds()', 'execute')
  then raise exception 'Unexpected maintenance grants'; end if;
end
$test$;

rollback;
