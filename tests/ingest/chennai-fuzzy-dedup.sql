\set ON_ERROR_STOP on
begin;

do $$
declare
  city_count integer;
  collision_count integer;
begin
  if session_user <> 'postgres' or (select rolsuper from pg_roles where rolname = session_user) then
    raise exception 'Run this test in a fresh non-superuser postgres session';
  end if;

  select count(*) into city_count from private.cities
    where slug in ('pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr');
  if city_count <> 6 then raise exception 'Expected six seeded cities'; end if;
  select count(*) into collision_count from (
    select btrim(regexp_replace(lower(label), '[^[:alnum:]]+', ' ', 'g'))
    from private.localities locality
    cross join lateral unnest(locality.aliases || locality.name) labels(label)
    group by 1 having count(distinct locality.city_id) > 1
  ) collisions;
  if collision_count <> 0 then raise exception 'Found % cross-city collisions', collision_count; end if;

  if (
    select count(*) from jsonb_to_recordset(public.ingest_localities('chennai')) l(name text, lng float8, lat float8)
    where l.name in ('Nesapakkam', 'Manimangalam', 'Mandaveli', 'Puzhuthivakkam', 'Kellys')
      and l.lng between 80.02 and 80.35 and l.lat between 12.78 and 13.25
  ) <> 5 or (
    select count(*) from jsonb_to_recordset(public.ingest_localities('chennai')) l(name text, aliases text[])
    join (values ('Semmencherry', 'Semmencheri'), ('Thiruvanmiyur', 'Thiruvanmayur')) expected(name, alias)
      on l.name = expected.name
    cross join lateral unnest(l.aliases) labels(alias)
    where labels.alias = expected.alias
  ) <> 2 or exists (
    select 1 from jsonb_to_recordset(public.ingest_localities('chennai')) l(name text, aliases text[])
    cross join lateral unnest(l.aliases || l.name) labels(label)
    where lower(btrim(label)) = 'omr'
  ) then raise exception 'Unexpected Chennai locality or alias seed'; end if;
  raise notice 'Five in-bounds pins, two aliases and zero normalized collisions across six cities';
end
$$;

do $$
declare
  source uuid := public.ingest_chrome_source('fb_chrome_chennai');
  boilerplate constant text := ' furnished independent property with attached bathroom and high speed wifi
    daily housekeeping with laundry service access to common areas and a fully equipped kitchen
    cooked meals available every morning and evening vegetarian food options provided
    gated entrance with cctv surveillance and biometric access for residents
    air conditioning power backup and dedicated parking for two wheelers
    comfortable mattress wardrobe study table and ergonomic chair included
    no brokerage charges please schedule a property tour before confirming your booking
    professional management and on site maintenance team available every day';
  example record;
  old_text text;
  new_text text;
  old_id uuid;
  cluster_id uuid;
  result jsonb;
  score real;
begin
  for example in select * from (values
    ('true near duplicate', 'Premium Men''s PG Anna Nagar 23k', 'Premium Men''s PG Anna Nagar 23k',
      'similar_text'),
    ('locality and rent differ', U&'Premium Men''s PG Anna Nagar \20B923,000 / \20B917,000 / \20B912,000',
      U&'Premium Men''s PG Saidapet \20B913,500', null),
    ('locality alone differs', 'Premium Men''s PG Anna Nagar 13.5k', 'Premium Men''s PG Saidapet 13.5k', null),
    ('rent alone differs', 'Premium Men''s PG Anna Nagar 23k', 'Premium Men''s PG Anna Nagar 13.5k', null),
    ('equivalent rent formats and locality aliases', 'Premium Men''s PG Annanagar 13.5k',
      U&'Premium Men''s PG Anna Nagar \20B913,500', 'similar_text'),
    ('same rent, incidental deposit differs', 'Premium Men''s PG Anna Nagar rent 13.5k deposit 25k',
      'Premium Men''s PG Anna Nagar rent 13.5k deposit 30k', 'similar_text'),
    ('exclusive gender differs', 'Premium PG bed Female only', 'Premium PG bed Male only', null),
    ('gender exclusion is ambiguous', 'Premium PG bed not for men', 'Premium PG bed Female only', 'similar_text'),
    ('mixed gender remains eligible', 'Premium PG beds for men and women', 'Premium PG bed Male only', 'similar_text')
  ) as cases(label, old_headline, new_headline, expected_reason)
  loop
    old_text := btrim(regexp_replace(lower(example.old_headline || boilerplate), '[^[:alnum:]]+', ' ', 'g'));
    new_text := btrim(regexp_replace(lower(example.new_headline || boilerplate || ' enquire today'), '[^[:alnum:]]+', ' ', 'g'));
    score := extensions.similarity(old_text, new_text);
    if score < 0.85 or score = 1 then
      raise exception 'Fixture "%" must exercise the fuzzy path, similarity %', example.label, score;
    end if;
    insert into private.ingest_items (source_id, external_id, stage, norm_text, text_hash)
    values (source, 'chennai-fuzzy-fixture-old', 'extracted', old_text, 'chennai-fuzzy-fixture-hash')
    returning id into old_id;
    result := public.ingest_check_item(source, 'chennai-fuzzy-fixture-new', null,
      'chennai-fuzzy-fixture-other-hash', new_text, '{}');
    if result->>'reason' is distinct from example.expected_reason
      or (result->>'duplicate')::boolean is distinct from (example.expected_reason is not null)
      or (example.expected_reason is not null and result->>'existing_id' is distinct from old_id::text)
      or result->>'phone_clusters_30d' is distinct from '0'
      or (result->'link_heal') is distinct from 'null'::jsonb then
      raise exception 'Case "%" got % (similarity %)', example.label, result, score;
    end if;
    result := public.ingest_check_item(source, 'chennai-fuzzy-fixture-new', null,
      'chennai-fuzzy-fixture-hash', new_text, '{}');
    if result->>'reason' is distinct from 'text_hash' then
      raise exception 'Case "%" changed exact text_hash behavior: %', example.label, result;
    end if;
    delete from private.ingest_items where id = old_id;
    raise notice '%: similarity %, fuzzy reason %', example.label, round(score::numeric, 6), example.expected_reason;
  end loop;

  new_text := btrim(regexp_replace('premium pg female only' || boilerplate, '[^[:alnum:]]+', ' ', 'g'));
  old_text := btrim(regexp_replace('premium pg male only' || boilerplate, '[^[:alnum:]]+', ' ', 'g'));
  insert into private.ingest_clusters (primary_phone_hash, last_posted_at)
  values ('chennai-fuzzy-phone', now()) returning id into cluster_id;
  insert into private.ingest_items (source_id, external_id, stage, norm_text, cluster_id, phone_hashes)
  values (source, 'chennai-fuzzy-fixture-incompatible', 'extracted', old_text, cluster_id, array['chennai-fuzzy-phone']);
  result := public.ingest_check_item(source, 'chennai-fuzzy-fixture-new', null, null, new_text, array['chennai-fuzzy-phone']);
  if result->>'duplicate' is distinct from 'false' or result->>'phone_clusters_30d' is distinct from '1' then
    raise exception 'A shared phone must still count one cluster and keep distinct listings: %', result;
  end if;
  insert into private.ingest_items (source_id, external_id, stage, norm_text)
  values (source, 'chennai-fuzzy-fixture-compatible', 'extracted',
    new_text || ' enquire today for availability and direct booking with the property manager for your preferred date')
  returning id into old_id;
  result := public.ingest_check_item(source, 'chennai-fuzzy-fixture-new', null, null, new_text, array['chennai-fuzzy-phone']);
  if result->>'reason' is distinct from 'similar_text' or result->>'existing_id' is distinct from old_id::text then
    raise exception 'Expected the compatible fuzzy candidate after the incompatible one: %', result;
  end if;
  raise notice 'Shared phone counted once and fuzzy search reached the compatible candidate';
end
$$;

insert into private.ingest_items (source_id, external_id, stage, norm_text)
select public.ingest_chrome_source('fb_chrome_chennai'), 'chennai-fuzzy-plan-' || n, 'extracted',
  repeat(md5(n::text) || ' ' || md5((n + 20000)::text) || ' ', 18)
from generate_series(1, 20000) n;
insert into private.ingest_items (source_id, external_id, stage, norm_text)
values (public.ingest_chrome_source('fb_chrome_chennai'), 'chennai-fuzzy-plan-match', 'extracted',
  'private room available in anna nagar with power backup and attached bathroom furnished for immediate move in');
-- Model a populated index after normal background flushing of the GIN pending list.
select gin_clean_pending_list('private.ingest_items_norm_text_trgm');
analyze private.ingest_items;

-- Load the extension for this standalone EXPLAIN as the RPC does via the migration preload.
select extensions.similarity('a', 'b');
set local pg_trgm.similarity_threshold = '0.85';
do $$
declare
  probe constant text := 'private room available in anna nagar with power backup and attached bathroom furnished for immediate move in now';
  plan json;
  result jsonb;
begin
  execute format($query$
    explain (analyze, format json)
    select i.id, i.norm_text, i.source_id from private.ingest_items i
    where i.seen_at >= now() - interval '21 days' and i.stage not in ('duplicate', 'failed')
      and i.norm_text operator(extensions.%%) %1$L
    order by extensions.similarity(i.norm_text, %1$L) desc, i.seen_at, i.id
  $query$, probe) into plan;
  if plan::text not like '%"Index Name": "ingest_items_norm_text_trgm"%' then
    raise exception 'Expected trigram GIN index in plan: %', plan;
  end if;
  result := public.ingest_check_item(public.ingest_chrome_source('fb_chrome_chennai'), 'chennai-fuzzy-plan-probe',
    null, null, probe, '{}');
  if result->>'reason' is distinct from 'similar_text' then raise exception 'Expected fuzzy match: %', result; end if;
  raise notice 'Trigram GIN plan confirmed with 20001 rows, execution time % ms', plan->0->>'Execution Time';
end
$$;

rollback;
