\set ON_ERROR_STOP on
begin;

do $test$
declare
  actor uuid := gen_random_uuid();
  area uuid := (select id from private.localities where name = 'Kharadi' limit 1);
  source_id uuid := (select id from private.ingest_sources where handle = 'nobroker_pune');
  preview jsonb;
  batch jsonb;
  version text;
  ids constant uuid[] := array[
    'ffffffff-ffff-4fff-8fff-000000000001', 'ffffffff-ffff-4fff-8fff-000000000002',
    'ffffffff-ffff-4fff-8fff-000000000003', 'ffffffff-ffff-4fff-8fff-000000000004'
  ]::uuid[];
  request_id uuid;
  flags text[];
  url text;
begin
  insert into auth.users (id, email) values (actor, 'pending-recheck@example.invalid');
  insert into private.curator_roles values (actor);
  for index in 1..4 loop
    url := 'https://www.nobroker.in/property/recheck-fixture-' || index || '/detail';
    flags := case index
      when 1 then array['date_unconfirmed','rent_unconfirmed']
      when 2 then array['removed_candidate']
      when 3 then array['multi_listing']
      else array['date_unconfirmed'] end;
    preview := jsonb_build_object(
      'title','Recheck fixture in Kharadi','locality_id',area,'category','flat','rent_basis','flat',
      'precision','approx_area','point',jsonb_build_array(73.94,18.55),'source_url',url,'broker_hint',false,
      'charges','[{"type":"rent","state":"unknown"},{"type":"deposit","state":"amount","amount_inr":60000,"due":"signing"}]'::jsonb
    );
    insert into private.ingest_items (id, source_id, external_id, canonical_url, stage, flags, locality_id, raw_text, seen_at)
    values (ids[index], source_id, 'pending-recheck-' || index, url, 'queued', flags, area, 'Flat for rent 42, 000',
      case when index = 4 then now() - interval '8 days' else now() - interval '1 day' end);
    insert into private.share_requests (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags, created_at)
    values (actor, gen_random_uuid(), 'pending', 'paste', ids[index], preview, flags, now() - interval '1 day')
    returning id into request_id;
    update private.ingest_items set share_request_id = request_id where id = ids[index];
  end loop;

  if has_function_privilege('authenticated', 'public.ingest_apply_pending_recheck(uuid,text,text,timestamptz,integer)', 'execute')
    or has_function_privilege('anon', 'public.ingest_pending_recheck_batch(text,uuid,integer)', 'execute')
  then raise exception 'Recheck RPC exposed to a user role'; end if;

  set local role service_role;
  batch := public.ingest_pending_recheck_batch('all', ids[1], 1);
  if jsonb_array_length(batch) <> 2 or batch->0->>'id' <> ids[2]::text
    or batch->0->>'category' is distinct from 'flat'
    or public.ingest_pending_recheck_batch('nextflat_pune', ids[1], 25) <> '[]'::jsonb
  then raise exception 'Cursor, lookahead, or source filter failed: %', batch; end if;
  if public.ingest_apply_pending_recheck(ids[1], 'stale:version', p_rent => 42000) is not null
    or public.ingest_apply_pending_recheck(ids[3], batch->1->>'version', p_dismiss_reason => 'recheck_source_gone') is not null
  then raise exception 'A stale or protected item changed'; end if;

  select candidate->>'version' into version from jsonb_array_elements(public.ingest_pending_recheck_batch('nobroker_pune')) candidate
    where candidate->>'id' = ids[1]::text;
  if public.ingest_apply_pending_recheck(ids[1], version, p_rent => 42000) is distinct from 'published'
  then raise exception 'Screened estimated-date publication failed'; end if;
  if public.ingest_apply_pending_recheck(ids[2], batch->0->>'version', p_dismiss_reason => 'recheck_source_redirected') is not null
  then raise exception 'A redirected source was dismissed'; end if;
  if public.ingest_apply_pending_recheck(ids[2], batch->0->>'version', p_dismiss_reason => 'recheck_source_gone') is distinct from 'dismissed'
  then raise exception 'Confirmed source removal was not dismissed'; end if;
  select candidate->>'version' into version from jsonb_array_elements(public.ingest_pending_recheck_batch('nobroker_pune', ids[3])) candidate
    where candidate->>'id' = ids[4]::text;
  if public.ingest_apply_pending_recheck(ids[4], version, p_rent => 42000) is not null
  then raise exception 'An old sighting qualified for an estimated date'; end if;
  reset role;

  if not exists (
    select 1 from private.ingest_items i join private.share_requests r on r.id = i.share_request_id
    join private.listings l on l.id = r.listing_id
    where i.id = ids[1] and i.stage = 'published' and r.state = 'approved' and l.posted_at is null
      and r.flags = array['date_estimated'] and l.last_confirmed_at is not null
      and exists (select 1 from private.listing_charges c where c.listing_id = l.id and c.type = 'rent' and c.amount_inr = 42000)
      and exists (select 1 from private.listing_charges c where c.listing_id = l.id and c.type = 'deposit' and c.amount_inr = 60000)
  ) or not exists (
    select 1 from private.share_requests where ingest_item_id = ids[2] and state = 'dismissed' and reason = 'recheck_source_gone'
  ) or not exists (
    select 1 from private.share_requests r where r.ingest_item_id = ids[3] and r.state = 'pending' and r.flags = array['multi_listing']
  ) then raise exception 'Unexpected persisted recheck outcome'; end if;
end
$test$;

do $test$
declare
  actor uuid := (select user_id from private.curator_roles where user_id = (
    select id from auth.users where email = 'pending-recheck@example.invalid'));
  area uuid := (select id from private.localities where name = 'Kharadi' limit 1);
  source_id uuid := (select id from private.ingest_sources where handle = 'fb_chrome_pune');
  item_id uuid;
  request_id uuid;
  candidate jsonb;
  flags text[];
  url text;
  result text;
begin
  for scenario in 1..4 loop
    item_id := gen_random_uuid();
    url := 'https://www.facebook.com/groups/123456789/posts/98765432' || scenario;
    flags := array['rent_unconfirmed'];
    if scenario <> 3 then flags := flags || array['date_estimated']; end if;
    if scenario = 4 then flags := flags || array['source_unverified']; end if;
    insert into private.ingest_items (id, source_id, external_id, canonical_url, stage, flags, locality_id, raw_text, seen_at)
    values (item_id, source_id, item_id::text, url, 'queued', flags, area, 'Flat for rent Rs 42000',
      now() - case when scenario = 2 then interval '8 days' else interval '1 day' end);
    insert into private.share_requests (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags)
    values (actor, gen_random_uuid(), 'pending', 'paste', item_id, jsonb_build_object(
      'title','Chrome recheck fixture in Kharadi','locality_id',area,'category','flat','rent_basis','flat',
      'precision','approx_area','point',jsonb_build_array(73.94,18.55),'source_url',url,
      'charges','[{"type":"rent","state":"unknown"}]'::jsonb), flags)
    returning id into request_id;
    update private.ingest_items set share_request_id = request_id where id = item_id;

    set local role service_role;
    select row into candidate from jsonb_array_elements(public.ingest_pending_recheck_batch('fb_chrome_pune')) row
      where row->>'id' = item_id::text;
    if candidate is null or not (candidate @> '{"source_kind":"chrome_push","posted_at":null,"date_from_connector":false,"allow_date_estimate":false}')
      or (candidate->'flags' ? 'date_estimated') is distinct from (scenario <> 3)
    then raise exception 'Unexpected Chrome recheck batch payload: %', candidate; end if;
    result := public.ingest_apply_pending_recheck(item_id, candidate->>'version', p_rent => 42000);
    reset role;

    if scenario = 1 then
      if result is distinct from 'published' or not exists (
        select 1 from private.share_requests r join private.listings l on l.id = r.listing_id
        where r.id = request_id and r.state = 'approved' and r.flags = array['date_estimated']
          and l.posted_at is null and l.last_confirmed_at is not null
      ) then raise exception 'Chrome recheck did not preserve and publish a recent estimate'; end if;
    elsif result is not null or not exists (
      select 1 from private.share_requests where id = request_id and state = 'pending'
    ) then raise exception 'Ineligible Chrome estimate changed in scenario %', scenario; end if;
  end loop;
end
$test$;

rollback;
