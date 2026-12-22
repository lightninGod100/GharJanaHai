\set ON_ERROR_STOP on
-- Run on a scratch database at 20261222080000. The migration and fixtures roll back.
begin;
set local statement_timeout = '30s';

insert into private.chrome_push_inbox
  (platform, source_handle, external_id, raw_text, canonical_url, photos, created_at, sort)
values
  ('facebook', 'fb_chrome_pune', 'analytics-old-a', 'Fixture body',
    'https://www.facebook.com/groups/pune/posts/123', '["https://scontent.fbcdn.net/fixture.jpg"]',
    now() - interval '10 days', null),
  ('facebook', 'fb_chrome_pune', 'analytics-old-b', 'Fixture body', '', '[]',
    now() - interval '10 days' + interval '2 minutes', 'CHRONOLOGICAL'),
  ('facebook', 'fb_chrome_pune', 'analytics-old-c', 'Fixture body', null, '[]',
    now() - interval '10 days' + interval '4 minutes 1 second', null),
  ('facebook', 'fb_chrome_pune', 'analytics-excluded', '[test] Fixture body', null, '[]',
    now() - interval '10 days', null),
  ('facebook', 'fb_chrome_pune', 'analytics-excluded-url', 'Fixture body', 'https://example.invalid/post', '[]',
    now() - interval '10 days', null);
\ir ../../supabase/migrations/20261222090000_chrome_push_batches_analytics.sql

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('b0000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'push-analytics-curator@example.com', '{}', '{}', now(), now());
insert into private.curator_roles values ('b0000000-0000-4000-8000-000000000001');

do $$
declare
  curator constant uuid := 'b0000000-0000-4000-8000-000000000001';
  source_id uuid := public.ingest_chrome_source('fb_chrome_pune');
  historical uuid;
  current_batch uuid;
  items jsonb;
  response jsonb;
  observed jsonb;
begin
  select batch_id into strict historical from private.chrome_push_inbox where external_id = 'analytics-old-a';
  if not exists (
    select 1 from private.chrome_push_batches where id = historical and backfilled and received = 2
      and enqueued = 2 and duplicates = 0 and rejected = 0 and with_links = 1 and with_photos = 1
      and pushed_at = now() - interval '10 days' and sort = 'CHRONOLOGICAL'
  ) or exists (
    select 1 from private.chrome_push_inbox
    where (external_id = 'analytics-old-b' and batch_id is distinct from historical)
      or (external_id = 'analytics-old-c' and (batch_id is null or batch_id = historical))
      or (external_id like 'analytics-excluded%' and batch_id is not null)
  ) then raise exception 'Historical sessions or test exclusions are incorrect'; end if;

  response := public.enqueue_chrome_push_batch('[{"platform":"facebook","source_handle":"fb_chrome_pune",
    "external_id":"analytics-old-a","raw_text":"Fixture body"}]');
  if response is distinct from '{"enqueued":0,"duplicate":1}'::jsonb then
    raise exception 'Legacy enqueue lost compatibility';
  end if;

  select jsonb_agg(jsonb_build_object('platform','facebook','source_handle','fb_chrome_pune',
    'external_id', external_id, 'raw_text', 'Fixture body')) into items
  from unnest(array['analytics-published','analytics-queued','analytics-dismissed','analytics-failed',
    'analytics-pending','analytics-expired','analytics-incomplete']) as fixture(external_id);
  items := items || '[{"platform":"facebook","source_handle":"fb_chrome_pune","external_id":"analytics-old-b",
    "raw_text":"Fixture body","canonical_url":"https://www.facebook.com/groups/pune/posts/234",
    "photos":["https://scontent.fbcdn.net/fixture.jpg"]}]'::jsonb;
  response := public.enqueue_chrome_push_batch(items, '{"received":9,"rejected":1,"platform":"facebook",
    "source_handle":"fb_chrome_pune","sort":"CHRONOLOGICAL"}');
  if response is distinct from '{"enqueued":8,"duplicate":0}'::jsonb then raise exception 'Enqueue totals are incorrect'; end if;
  select batch_id into strict current_batch from private.chrome_push_inbox where external_id = 'analytics-old-b';
  if current_batch is null or current_batch = historical then raise exception 'Link upgrade kept its old batch'; end if;

  perform public.enqueue_chrome_push_batch('[{"platform":"facebook","source_handle":"fb_chrome_pune",
    "external_id":"analytics-excluded-live","raw_text":"[test] Fixture body"}]');
  update private.chrome_push_inbox
  set state = case when external_id = 'analytics-failed' then 'failed'
    when external_id = 'analytics-pending' then 'processing' else 'done' end
  where batch_id = current_batch and external_id <> 'analytics-old-b';

  insert into private.ingest_items (source_id, external_id, stage, posted_at)
  select source_id, external_id, stage, case when external_id = 'analytics-expired' then now() - interval '30 days' end
  from (values ('analytics-published','queued'),('analytics-queued','queued'),('analytics-dismissed','queued'),
    ('analytics-failed','failed'),('analytics-expired','queued'),('analytics-incomplete','extracted')) as fixture(external_id,stage);
  insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id)
  select curator, gen_random_uuid(), 'paste', '{}', fixture.state, item.id
  from (values ('analytics-published','revoked'),('analytics-queued','pending'),
    ('analytics-dismissed','dismissed'),('analytics-expired','pending')) as fixture(external_id,state)
  join private.ingest_items item using (external_id);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', curator)::text, true);
  response := public.dev_recent_push_batches(50);
  select batch into strict observed from jsonb_array_elements(response->'batches') batch
  where batch->>'id' = current_batch::text;
  if not observed @> '{"received":9,"enqueued":8,"duplicates":0,"rejected":1,"with_links":1,"with_photos":1,
    "pending":2,"done":5,"failed":1,"published":1,"queued":1,"wasted":4,"backfilled":false}'::jsonb
    or observed ?| array['raw_text','canonical_url','photos','external_id']
    or jsonb_array_length(response->'batches') <> (select count(*) from private.chrome_push_batches) - 1
  then raise exception 'Live push outcomes or exclusions are incorrect: %', response; end if;
  update private.share_requests set state = 'approved'
  where ingest_item_id = (select id from private.ingest_items where external_id = 'analytics-queued');
  update private.chrome_push_inbox set state = 'done' where external_id = 'analytics-pending';
  select batch into strict observed from jsonb_array_elements(public.dev_recent_push_batches(50)->'batches') batch
  where batch->>'id' = current_batch::text;
  if not observed @> '{"pending":1,"done":6,"published":2,"queued":0}'::jsonb then
    raise exception 'Capture outcomes did not follow the live inbox and curator states: %', observed;
  end if;

  response := public.enqueue_chrome_push_batch('[]', '{"received":1,"rejected":1,"platform":"wa_channel",
    "source_handle":"wa_channel_pune"}');
  if response is distinct from '{"enqueued":0,"duplicate":0}'::jsonb or not exists (
    select 1 from private.chrome_push_batches where source_handle = 'wa_channel_pune'
      and received = 1 and rejected = 1 and enqueued = 0 and duplicates = 0
      and with_links = 0 and with_photos = 0 and not backfilled
  ) then raise exception 'Rejected-only push was not recorded'; end if;

  if jsonb_array_length(public.dev_recent_push_batches(0)->'batches') <> 1 then
    raise exception 'Limit was not clamped';
  end if;
  if has_function_privilege('service_role', 'public.dev_recent_push_batches(integer)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.enqueue_chrome_push_batch(jsonb,jsonb)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.enqueue_chrome_push_batch(jsonb,jsonb)', 'EXECUTE')
  then raise exception 'Unexpected RPC grants'; end if;
end
$$;

set local role anon;
do $$
begin
  perform public.dev_recent_push_batches();
  raise exception 'Anonymous call succeeded';
exception when insufficient_privilege then null;
end
$$;
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000002"}', true);
do $$
begin
  perform public.dev_recent_push_batches();
  raise exception 'Non-dev call succeeded';
exception when insufficient_privilege then
  if sqlerrm <> 'Dev access required' then raise; end if;
end
$$;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-000000000001"}', true);
do $$
begin
  if not (public.dev_recent_push_batches() ? 'fetched_at') then raise exception 'Dev call failed'; end if;
end
$$;
rollback;
