\set ON_ERROR_STOP on
begin;

do $$
declare
  claims jsonb;
  src uuid;
  pune_rooms uuid;
  run_id uuid;
  locality uuid;
  posted_item uuid;
  request_id uuid;
  actor constant uuid := 'b0010000-0000-4000-8000-000000000001';
  channel_url constant text := 'https://t.me/housingbangalore/912378';
  copy constant text := ' furnished independent property with attached bathroom and high speed wifi daily housekeeping with laundry service access to common areas and a fully equipped kitchen cooked meals available with vegetarian food options parking with CCTV plus power backup please schedule a tour before booking';
  pune_copy constant text := ' monthly professional laundry neighbors permit parking furnished terrace attached cabinet kitchen windows refrigerator electric stove caretaker security daytime visitor access shared common garden deposit refundable';
  roi jsonb;
begin
  if session_user <> 'postgres' or (select rolsuper from pg_roles where rolname = session_user) then
    raise exception 'Expected a non-superuser postgres session';
  end if;
  set local role service_role;
  claims := public.ingest_claim_sources(true, array['HousingBangalore_bengaluru', 'pune_flats_pg_Room', 'pune_loksevak']);
  reset role;
  if jsonb_array_length(claims) <> 3 or not claims @> '[
    {"handle":"HousingBangalore_bengaluru","kind":"tg_channel","city":"bengaluru","config":{"url":"https://t.me/s/HousingBangalore","access":"Public Telegram channel post"}},
    {"handle":"pune_flats_pg_Room","kind":"tg_channel","city":"pune"},
    {"handle":"pune_loksevak","kind":"tg_channel","city":"pune"}
  ]'::jsonb then raise exception 'Unexpected Telegram claims %', claims; end if;
  select (value->>'source_id')::uuid, (value->>'run_id')::uuid into src, run_id
    from jsonb_array_elements(claims) where value->>'handle' = 'HousingBangalore_bengaluru';
  select (value->>'source_id')::uuid into pune_rooms from jsonb_array_elements(claims) where value->>'handle' = 'pune_flats_pg_Room';
  select l.id into strict locality from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = 'bengaluru' and l.name = 'HSR Layout';

  insert into auth.users (id, email, aud, role) values (actor, 'telegram-roi@example.com', 'authenticated', 'authenticated');
  insert into private.curator_roles (user_id) values (actor);
  insert into private.ingest_items (source_id, run_id, external_id, canonical_url, stage, posted_at, locality_id, raw_text, norm_text)
    values (src, run_id, '912378', channel_url, 'queued', now() - interval '1 day', locality, 'HSR Layout room is available',
      'premium pg hsr layout 15k' || copy) returning id into posted_item;
  insert into private.ingest_items (source_id, external_id, canonical_url, stage, norm_text, text_hash)
    values (pune_rooms, '912378', 'https://t.me/pune_flats_pg_room/912378', 'skipped_prefilter', 'premium pg baner 15k' || pune_copy, 'pune-fixture-hash');
  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id)
    values (actor, gen_random_uuid(), 'text', jsonb_build_object('source_url', channel_url), 'pending', posted_item)
    returning id into request_id;
  update private.ingest_items set share_request_id = request_id where id = posted_item;
  set local role service_role;
  if public.ingest_check_item(src, '912378', null, null, null, '{}')->>'existing_id' is distinct from posted_item::text
    or public.ingest_check_item(src, 'fresh', null, null, 'premium pg hsr layout 15k' || copy || ' enquire today', '{}')->>'reason' is distinct from 'similar_text'
    or (public.ingest_check_item(src, 'fresh', null, null, 'premium pg baner 15k' || pune_copy || ' enquire today', '{}')->>'duplicate')::boolean is distinct from false
      or (public.ingest_check_item(src, 'fresh', null, 'pune-fixture-hash', null, '{}')->>'duplicate')::boolean is distinct from false
    or public.ingest_check_item(src, 'fresh', channel_url, null, null, '{}')->>'reason' is distinct from 'canonical_url'
  then raise exception 'Unexpected Telegram duplicate match. External %, HSR %, Baner %',
    public.ingest_check_item(src, '912378', null, null, null, '{}'),
    public.ingest_check_item(src, 'fresh', null, null, 'premium pg hsr layout 15k' || copy || ' enquire today', '{}'),
    public.ingest_check_item(src, 'fresh', null, null, 'premium pg baner 15k' || pune_copy || ' enquire today', '{}'); end if;
  if not public.ingest_pending_rechecks('HousingBangalore_bengaluru', null) @> jsonb_build_array(
    jsonb_build_object('id', posted_item, 'canonical_url', channel_url, 'date_from_connector', true))
    or jsonb_array_length(public.ingest_pending_rechecks('pune_flats_pg_Room', null)) <> 0 then
    raise exception 'Telegram source-dated recheck leaked across cities';
  end if;
  reset role;

  insert into private.ingest_items (source_id, external_id, stage)
    values (src, '912379', 'skipped_prefilter');
  perform private.refresh_analytics();
  if not exists (select from private.analytics_daily where source = 'telegram' and city = 'bengaluru' and metric = 'wasted' and value = 1)
    or not exists (select from private.analytics_daily where source = 'telegram' and city = 'pune' and metric = 'wasted' and value = 1)
  then raise exception 'Analytics attribution failed'; end if;
  perform private.refresh_channel_roi();
  perform set_config('request.jwt.claim.sub', actor::text, true);
  set local role authenticated;
  roi := public.dev_channel_roi();
  reset role;
  if not roi->'channels' @> '[{"platform":"telegram","channel_key":"housingbangalore_bengaluru","label":"Housing Bangalore (Telegram)"}]'
    or not roi->'rows' @> '[
      {"platform":"telegram","city":"bengaluru","channel_key":"housingbangalore_bengaluru","scanned":2,"needs_review":1,"linkless":1},
      {"platform":"telegram","city":"pune","channel_key":"pune_flats_pg_room","scanned":1,"wasted":1}
    ]'::jsonb or roi->'rows' @> '[{"platform":"telegram","city":"pune","channel_key":"housingbangalore_bengaluru"}]'::jsonb
  then raise exception 'Channel ROI attribution failed %', roi; end if;
  if has_table_privilege('anon', 'private.ingest_sources', 'select')
    or has_table_privilege('authenticated', 'private.capture_channels', 'select')
    or has_function_privilege('anon', 'public.dev_channel_roi()', 'execute')
    or has_function_privilege('authenticated', 'public.ingest_check_item(uuid,text,text,text,text,text[])', 'execute')
  then raise exception 'Private ingest and ROI access was widened'; end if;
  raise notice 'Three service-role claims, city-scoped fuzzy dedup and source-dated recheck, two analytics/ROI cities, and private grants verified';
end
$$;
rollback;




