\set ON_ERROR_STOP on
-- Run on a scratch database with the analytics migrations applied. All fixtures roll back.
begin;
set local statement_timeout = '30s';

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('c0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'poll-curator@example.com', '{}', '{}', now(), now()),
  ('c0000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'poll-regular@example.com', '{}', '{}', now(), now());
insert into private.curator_roles values ('c0000000-0000-4000-8000-000000000001');

set local role anon;
do $$
begin
  perform public.dev_recent_ingest_runs();
  raise exception 'Anonymous call succeeded';
exception when insufficient_privilege then null;
end
$$;
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-000000000002"}', true);
do $$
begin
  perform public.dev_recent_ingest_runs();
  raise exception 'Non-dev call succeeded';
exception when insufficient_privilege then
  if sqlerrm <> 'Dev access required' then raise; end if;
end
$$;
reset role;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-000000000001"}', true);

do $$
declare
  actor constant uuid := 'c0000000-0000-4000-8000-000000000001';
  fixture_source uuid;
  fixture_run uuid;
  other_run_id uuid;
  fixture_listing uuid;
  fixture_city uuid;
  fixture_locality uuid;
  response jsonb;
  observed jsonb;
begin
  if has_function_privilege('anon', 'public.dev_recent_ingest_runs(integer)', 'EXECUTE')
    or has_function_privilege('service_role', 'public.dev_recent_ingest_runs(integer)', 'EXECUTE')
    or not has_function_privilege('authenticated', 'public.dev_recent_ingest_runs(integer)', 'EXECUTE')
  then raise exception 'Unexpected RPC grants'; end if;

  insert into private.ingest_sources (kind, handle, label)
  values ('portal_search', 'nobroker_analytics_fixture', 'NoBroker Fixture')
  returning id into fixture_source;
  insert into private.ingest_runs (source_id, started_at, finished_at, status, http_status, fetched, new_items,
    dup_items, skipped_items, error)
  values (fixture_source, now() + interval '1 minute', now() + interval '1 minute 2.4 seconds', 'failed', 503, 12, 9,
    2, 1, 'SECRET_MARKER https://example.invalid/private')
  returning id into fixture_run;
  insert into private.ingest_runs (source_id, started_at)
  values (fixture_source, now() + interval '30 seconds') returning id into other_run_id;
  insert into private.ingest_runs (source_id, started_at, finished_at, status)
  select fixture_source, now() - make_interval(secs => n), now(), 'ok' from generate_series(1, 52) n;

  with hidden_sources as (
    insert into private.ingest_sources (kind, handle, label)
    values ('portal_search', 'nextflat_test_fixture', 'Test fixture'),
      ('tg_channel', 'synthetic-fixture', 'Synthetic fixture'),
      ('chrome_push', 'fb_analytics_fixture', 'Chrome fixture')
    returning id
  )
  insert into private.ingest_runs (source_id, started_at)
  select id, now() + interval '2 minutes' from hidden_sources;

  insert into private.cities (slug, name) values ('poll-analytics-fixture', 'Poll analytics') returning id into fixture_city;
  insert into private.localities (city_id, name) values (fixture_city, 'Poll analytics') returning id into fixture_locality;
  insert into private.listings (locality_id, title, category, source_kind, point, precision, state, expires_at)
  values (fixture_locality, 'SECRET_MARKER', 'room', 'curated',
    extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326), 'approx_area', 'published', now() + interval '1 day')
  returning id into fixture_listing;
  insert into private.ingest_items (source_id, run_id, external_id, stage, posted_at, raw_text, canonical_url)
  select fixture_source, fixture_run, fixture.external_id, fixture.stage, now() - make_interval(days => fixture.age),
    'SECRET_MARKER contact@example.invalid', 'https://www.nobroker.in/property/fixture/detail'
  from (values ('linked-listing','queued',0), ('published-stage','published',0), ('review','queued',0),
    ('changes','queued',0), ('dismissed','queued',0), ('expired','queued',30), ('duplicate','duplicate',0),
    ('in-flight','fetched',0), ('failed','failed',0)) fixture(external_id,stage,age);
  insert into private.ingest_items (source_id, run_id, external_id, stage)
  values (fixture_source, other_run_id, 'other-run', 'published'), (fixture_source, null, 'no-run', 'published');

  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, listing_id)
  select actor, gen_random_uuid(), 'paste', '{"title":"SECRET_MARKER"}', fixture.state, item.id,
    case when fixture.external_id = 'linked-listing' then fixture_listing end
  from (values ('linked-listing','pending'), ('review','pending'), ('changes','needs_changes'),
    ('dismissed','dismissed'), ('expired','pending')) fixture(external_id,state)
  join private.ingest_items item using (external_id)
  where item.run_id = fixture_run;

  response := public.dev_recent_ingest_runs(60);
  observed := response->'runs'->0;
  if jsonb_array_length(response->'runs') is distinct from 50
    or jsonb_array_length(public.dev_recent_ingest_runs(0)->'runs') is distinct from 1
    or jsonb_array_length(public.dev_recent_ingest_runs(null)->'runs') is distinct from 30
    or response->>'fetched_at' is null
    or observed->>'id' is distinct from fixture_run::text
    or (not observed @> '{"source":"nobroker","handle":"nobroker_analytics_fixture","label":"NoBroker Fixture",
      "status":"failed","error":"HTTP 503","duration_ms":2400,"fetched_items":12,"new_items":9,"dup_items":2,
      "skipped_items":1,"published":2,"queued":2,"wasted":3,"failed":1}'::jsonb)
    or (response->'runs'->1->>'id') is distinct from other_run_id::text
    or (not response->'runs'->1 @> '{"duration_ms":null,"finished_at":null,"status":"running","published":1,"queued":0,"wasted":0}'::jsonb)
  then raise exception 'Incorrect limits, metadata or per-run outcome counts'; end if;

  if response::text ~* 'SECRET_MARKER|example[.]invalid|https://|contact@'
    or exists (
      select 1 from jsonb_array_elements(response->'runs') run
      cross join lateral jsonb_object_keys(run) field
      where field not in ('id','started_at','finished_at','duration_ms','source','handle','label','status','error',
        'fetched_items','new_items','dup_items','skipped_items','published','queued','wasted','failed')
    )
  then raise exception 'Unexpected private content in poll response'; end if;

  update private.share_requests set state = 'approved'
  where ingest_item_id = (select id from private.ingest_items where external_id = 'review' and ingest_items.run_id = fixture_run);
  observed := public.dev_recent_ingest_runs(1)->'runs'->0;
  if not observed @> '{"published":3,"queued":1,"wasted":3,"failed":1}'::jsonb then
    raise exception 'Poll outcomes did not follow the curator state';
  end if;
end
$$;

set local role authenticated;
do $$
begin
  if not (public.dev_recent_ingest_runs() ? 'fetched_at') then raise exception 'Dev call failed'; end if;
end
$$;
rollback;
