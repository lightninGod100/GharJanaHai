\set ON_ERROR_STOP on
begin;

do $$
declare
  city_count integer;
begin
  select count(*) into city_count from private.cities
    where slug in ('pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr');
  if city_count <> 6 then raise exception 'Expected six seeded cities'; end if;
  if exists (
    select 1
    from private.localities locality
    join private.cities city on city.id = locality.city_id
    cross join lateral unnest(locality.aliases || locality.name) labels(label)
    where city.slug in ('pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr')
    group by lower(trim(regexp_replace(label, '[^[:alnum:]]+', ' ', 'g')))
    having count(distinct city.id) > 1
  ) then raise exception 'Cross-city locality alias collision'; end if;
  if (
    select count(*) from jsonb_to_recordset(public.ingest_localities('chennai')) l(name text, lng float8, lat float8)
    where l.name in ('Adambakkam', 'Perumbakkam', 'Kundrathur', 'Mugalivakkam', 'Keelkattalai',
      'Kandanchavadi', 'Ekkatuthangal', 'Santhome', 'Jafferkhanpet', 'Kuthambakkam', 'Iyyappanthangal')
      and l.lng between 80.02 and 80.35 and l.lat between 12.78 and 13.25
  ) <> 11 or (
    select count(*) from jsonb_to_recordset(public.ingest_localities('chennai')) l(name text, aliases text[])
    join (values ('Ashok Nagar Chennai', 'Ashok Nagar'), ('KK Nagar Chennai', 'KK Nagar'), ('Anna Nagar', 'Annanagar'),
      ('Nungambakkam', 'Nugambakkam'), ('Koyambedu', 'Koyambed'), ('Perungudi', 'Perugundi'),
      ('Semmencherry', 'Semmenchery')) expected(name, alias) on l.name = expected.name and expected.alias = any(l.aliases)
  ) <> 7 then raise exception 'Missing Chennai alias or locality pin'; end if;
  raise notice 'Chennai pins and aliases verified across all six cities';
end
$$;

do $$
declare
  post_id constant text := '202612240400001';
  url constant text := 'https://www.facebook.com/groups/chennai/posts/202612240400001';
  handle constant text := 'fb_chrome_chennai';
  inbox private.chrome_push_inbox;
  old_id uuid;
  save_id uuid;
  source_id uuid := public.ingest_chrome_source(handle);
  input jsonb;
begin
  insert into private.chrome_push_inbox
    (source_handle, platform, external_id, canonical_url, raw_text, state, attempts, last_error, retry_after, claimed_at, processed_at)
  values (handle, 'facebook', post_id, url, 'Earlier flat post with additional content', 'failed', 3, 'HTTP 503', now(), now(), now())
  returning id into old_id;
  insert into private.ingest_items (source_id, external_id, canonical_url, stage, norm_text, text_hash)
  values (source_id, post_id, url, 'failed', 'earlier flat post with additional content', 'failed-capture-fixture')
  returning id into save_id;

  input := jsonb_build_object('platform', 'facebook', 'source_handle', handle, 'external_id', 'different-id',
    'canonical_url', url, 'raw_text', 'Refreshed flat post', 'photos', '["https://scontent.fbcdn.net/unit.jpg"]'::jsonb);
  if not (public.enqueue_chrome_push_batch(jsonb_build_array(input)) @> '{"enqueued":1,"duplicate":0}') then
    raise exception 'Failed row did not requeue by canonical URL';
  end if;
  select * into strict inbox from private.chrome_push_inbox where source_handle = handle and external_id = post_id;
  if inbox.id = old_id or inbox.state <> 'pending' or inbox.attempts <> 0 or inbox.last_error is not null
    or inbox.retry_after is not null or inbox.processed_at is not null or inbox.claimed_at is not null
    or inbox.raw_text <> 'Refreshed flat post' or inbox.photos <> '["https://scontent.fbcdn.net/unit.jpg"]' then
    raise exception 'Requeued capture has an invalid payload or retained the failed lease';
  end if;
  if public.ingest_check_item(source_id, post_id, url, 'failed-capture-fixture',
      'earlier flat post with additional content', '{}')->>'duplicate' <> 'false' then
    raise exception 'Failed extraction is still treated as a duplicate';
  end if;
  if not (public.ingest_save_item(jsonb_build_object('source_id', source_id, 'external_id', post_id,
      'canonical_url', url, 'stage', 'skipped_prefilter')) @> jsonb_build_object('stage', 'skipped_prefilter', 'id', save_id))
  then raise exception 'Retry did not replace the failed ingest item in place'; end if;

  select * into strict inbox from public.claim_chrome_push_batch(25) where id = inbox.id;
  if not public.finish_chrome_push_item(inbox.id, 'provider_deferred', 'HTTP 429', inbox.attempts, inbox.claimed_at)
  then raise exception 'Provider deferral failed'; end if;
  select * into strict inbox from private.chrome_push_inbox c where c.id = inbox.id;
  if inbox.state <> 'pending' or inbox.attempts <> 0 or inbox.retry_after is distinct from now() + interval '15 minutes'
    or inbox.last_error <> 'HTTP 429' or inbox.claimed_at is not null or inbox.processed_at is not null
    then raise exception 'Provider deferral burned an attempt or lost diagnostics'; end if;
  if exists (select 1 from public.claim_chrome_push_batch(25) c where c.id = inbox.id) then
    raise exception 'Deferred item became claimable early';
  end if;
  update private.chrome_push_inbox c set retry_after = now(), created_at = now() - interval '24 hours' where c.id = inbox.id;
  select c.* into strict inbox from public.claim_chrome_push_batch(25) c where c.id = inbox.id;
  if not public.finish_chrome_push_item(inbox.id, 'provider_deferred', 'HTTP 503', inbox.attempts, inbox.claimed_at)
    then raise exception 'Aged claim could not finish'; end if;
  if not exists (select 1 from private.chrome_push_inbox c where c.id = inbox.id
      and c.state = 'failed' and c.retry_after is null and c.processed_at is not null)
    then raise exception 'Provider deferral did not stop at the age cap'; end if;

  if not (public.enqueue_chrome_push_batch(jsonb_build_array((input - 'raw_text') || jsonb_build_object(
      'external_id', post_id, 'canonical_url', null, 'photos', '[]'::jsonb))) @> '{"enqueued":1,"duplicate":0}')
  then raise exception 'Failed row did not requeue by external ID'; end if;
  select * into strict inbox from private.chrome_push_inbox c where c.source_handle = handle and c.external_id = post_id;
  if inbox.canonical_url is distinct from url or inbox.raw_text <> 'Refreshed flat post' or inbox.photos <> '["https://scontent.fbcdn.net/unit.jpg"]'
    then raise exception 'External-ID retry lost saved link or photos'; end if;
  if not (public.enqueue_chrome_push_batch(jsonb_build_array(input, input || jsonb_build_object('external_id', post_id)))
    @> '{"enqueued":0,"duplicate":2}') then raise exception 'Pending row was counted twice'; end if;
  input := jsonb_build_object('source_handle', 'wa_channel_chennai', 'platform', 'wa_channel', 'external_id', 'first',
    'canonical_url', 'https://whatsapp.com/channel/12345', 'raw_text', 'First WhatsApp capture');
  perform public.enqueue_chrome_push_batch(jsonb_build_array(input));
  update private.chrome_push_inbox set state = 'failed' where source_handle = 'wa_channel_chennai' and external_id = 'first';
  if not (public.enqueue_chrome_push_batch(jsonb_build_array(input || jsonb_build_object('external_id', 'second')))
    @> '{"enqueued":1,"duplicate":0}') or not exists (select 1 from private.chrome_push_inbox
      where source_handle = 'wa_channel_chennai' and external_id = 'first' and state = 'failed')
    then raise exception 'A shared WhatsApp channel URL matched a different post'; end if;
  raise notice 'Canonical URL and external ID re-push, failed extraction replay, and capped deferrals verified';
end
$$;

insert into auth.users (id, email, created_at, raw_user_meta_data)
values ('ca000000-0000-4000-8000-000000000001', 'resilience-curator@example.com', now(), '{}');
insert into private.curator_roles values ('ca000000-0000-4000-8000-000000000001');
set local request.jwt.claim.sub = 'ca000000-0000-4000-8000-000000000001';

do $$
declare
  input jsonb := '[{"platform":"facebook","source_handle":"fb_chrome_chennai","external_id":"fixture-system-failure","raw_text":"Failed ingest fixture"},
    {"platform":"facebook","source_handle":"fb_chrome_chennai","external_id":"fixture-content-waste","raw_text":"Wasted content fixture"}]';
  target_batch uuid;
  output jsonb;
begin
  perform public.enqueue_chrome_push_batch(input);
  update private.chrome_push_inbox set state = 'failed', last_error = 'HTTP 503', processed_at = now()
  where external_id = 'fixture-system-failure'
  returning batch_id into target_batch;
  update private.chrome_push_inbox set state = 'done', processed_at = now() where external_id = 'fixture-content-waste';
  insert into private.ingest_items (source_id, external_id, stage)
  values (public.ingest_chrome_source('fb_chrome_chennai'), 'fixture-content-waste', 'skipped_prefilter');
  select batch into output from jsonb_array_elements(public.dev_recent_push_batches()->'batches') batch
  where batch->>'id' = target_batch::text;
  if not coalesce(output @> '{"failed":1,"wasted":1}', false) then
    raise exception 'Push activity mixed system failures into waste: %', output;
  end if;
  raise notice 'Push activity counts failed and wasted separately';
end
$$;

insert into private.ingest_items (source_id, external_id, stage, norm_text)
select public.ingest_chrome_source('fb_chrome_chennai'), 'trgm-corpus-' || n, 'extracted',
  repeat('balcony privacy kitchen western bathroom furnished mattress wardrobe lift gym ' ||
    md5(n::text) || ' ', 13)
from generate_series(1, 20000) n;
insert into private.ingest_items (source_id, external_id, stage, norm_text)
values (public.ingest_chrome_source('fb_chrome_chennai'), 'trgm-target', 'extracted',
  repeat('exclusive replacement for a tenant occupying a bedroom near taramani railway station with washing machine ', 13));
analyze private.ingest_items;
set local statement_timeout = '5s';
set local pg_trgm.similarity_threshold = '0.85';

do $$
declare
  probe text := repeat('exclusive replacement for a tenant occupying a bedroom near taramani railway station with washing machine ', 13) || ' view';
  plan jsonb;
  result jsonb;
  started timestamptz;
begin
  execute format('explain (analyze, buffers, format json)
    select i.id from private.ingest_items i
    where i.seen_at >= now() - interval ''21 days'' and i.stage not in (''duplicate'', ''failed'')
      and i.norm_text operator(extensions.%%) %L
    order by extensions.similarity(i.norm_text, %L) desc, i.seen_at, i.id limit 1', probe, probe) into plan;
  if plan::text not like '%ingest_items_norm_text_trgm%' then
    raise exception 'Expected a trigram index plan with default planner settings: %', plan;
  end if;
  perform set_config('pg_trgm.similarity_threshold', '1', true);
  started := clock_timestamp();
  result := public.ingest_check_item(public.ingest_chrome_source('fb_chrome_chennai'), 'trgm-new', null, null, probe, '{}');
  if result->>'reason' is distinct from 'similar_text' or length(probe) < 1167
    or current_setting('pg_trgm.similarity_threshold')::numeric <> 1
    then raise exception 'Long near duplicate or scoped threshold failed: %', result;
  end if;
  raise notice 'Trigram index plan took % ms. RPC for % characters took % ms.',
    plan->0->>'Execution Time', length(probe), round(extract(epoch from clock_timestamp() - started) * 1000, 3);
end
$$;

rollback;
