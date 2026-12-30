\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('ba000000-0000-4000-8000-000000000001', 'curation-city-fixture@example.com', '{}', '{}'),
  ('ba000000-0000-4000-8000-000000000002', 'curation-city-owner@example.com', '{}', '{}');
insert into private.curator_roles values ('ba000000-0000-4000-8000-000000000001');

insert into private.ingest_sources (kind, handle, label, city_id)
select 'reddit_api', 'curation_city_' || slug, name || ' fixture', id
from private.cities where slug in ('pune', 'bengaluru', 'hyderabad');

insert into private.ingest_items (source_id, external_id, stage, seen_at, raw_text)
select source.id, fixture.external_id, fixture.stage, now() - fixture.age, fixture.external_id
from (values
  ('hyderabad', 'Curation city Hyderabad import', 'queued', interval '1 day'),
  ('bengaluru', 'Curation city Bengaluru incomplete', 'failed', interval '2 days'),
  ('hyderabad', 'Curation city Hyderabad incomplete', 'failed', interval '3 days')
) fixture(city, external_id, stage, age)
join private.ingest_sources source on source.handle = 'curation_city_' || fixture.city;

insert into private.ingest_items (source_id, external_id, stage, raw_text)
select source.id, 'Curation city Pune incomplete ' || n, 'failed', 'Curation city Pune incomplete ' || n
from private.ingest_sources source cross join generate_series(1, 101) n
where source.handle = 'curation_city_pune';

insert into private.listings (locality_id, title, category, source_kind, point, precision)
select loc.id, 'Curation city ' || city.name || ' listing', 'flat', 'curated',
  extensions.st_setsrid(extensions.st_makepoint(78.4, 17.4), 4326), 'approx_area'
from private.cities city
cross join lateral (select id from private.localities where city_id = city.id order by id limit 1) loc
where city.slug in ('pune', 'bengaluru', 'hyderabad');

insert into private.listing_reports (listing_id, reporter_id, kind)
select id, 'ba000000-0000-4000-8000-000000000002', 'taken'
from private.listings where title like 'Curation city % listing';

insert into private.share_requests (owner_id, create_key, input_kind, preview, state, flags)
select 'ba000000-0000-4000-8000-000000000002', gen_random_uuid(), 'paste',
  jsonb_build_object('title', fixture.title, 'locality_id', loc.id, 'source_url', fixture.url,
    'posted_on', fixture.posted, 'category', 'flat', 'charges', '[]'::jsonb),
  fixture.state, fixture.flags
from (values
  ('pune', 'Curation city Pune manual', 'pending', array['broker'], null, current_date),
  ('bengaluru', 'Curation city Bengaluru manual', 'pending', array['broker'], 'https://www.reddit.com/r/example/comments/abc123/fixture/', current_date),
  ('bengaluru', 'Curation city Bengaluru expired', 'pending', array['broker'], null, current_date - 35),
  ('hyderabad', '[Test] Curation city Hyderabad', 'pending', array['broker'], null, current_date),
  (null, 'Curation city unknown manual', 'pending', array[]::text[], null, current_date)
) fixture(city, title, state, flags, url, posted)
left join private.cities city on city.slug = fixture.city
left join lateral (select id from private.localities where city_id = city.id order by id limit 1) loc on true;

insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id, listing_id)
select 'ba000000-0000-4000-8000-000000000002', gen_random_uuid(), 'paste',
  jsonb_build_object('title', fixture.title, 'category', 'flat', 'charges', '[]'::jsonb),
  fixture.state, item.id, listing.id
from (values
  ('Curation city Hyderabad import', 'pending', 'Curation city Hyderabad import', null),
  ('Curation city Hyderabad approved', 'approved', null, 'Curation city Hyderabad listing')
) fixture(title, state, external_id, listing_title)
left join private.ingest_items item on item.external_id = fixture.external_id
left join private.listings listing on listing.title = fixture.listing_title;

-- Assertions run as the same role and actor as the RPC clients.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ba000000-0000-4000-8000-000000000001"}', true);
do $test$
declare
  legacy jsonb := public.list_curation_v2();
  filtered jsonb;
  first_page jsonb;
  next_page jsonb;
  city_slug text;
begin
  if legacy is distinct from public.list_curation_v2('{"city":null}')
    or legacy#>>'{counts,filtered_total}' <> '4'
    or legacy->'available_cities' <> '[{"city":"bengaluru","count":1},{"city":"hyderabad","count":1},{"city":"pune","count":1}]'
    or not (legacy->'items' @> '[{"city":null,"preview":{"title":"Curation city unknown manual"}}]')
  then raise exception 'Legacy queue or unfiltered facets differ: %', legacy;
  end if;

  foreach city_slug in array array['pune', 'bengaluru', 'hyderabad'] loop
    if public.curator_tab_counts(false, city_slug)->'reports' is distinct from public.dev_listing_report_queue(false, city_slug)->'filtered_total'
      or public.curator_tab_counts(false, city_slug)->'incomplete' is distinct from public.curator_incomplete_ingest(false, city_slug)->'filtered_total'
    then raise exception 'Badge counts disagree with queue totals for %', city_slug;
    end if;
    filtered := public.list_curation_v2(jsonb_build_object('city', city_slug));
    if jsonb_array_length(filtered->'items') <> 1
      or filtered#>>'{items,0,city}' is distinct from city_slug
      or filtered#>>'{counts,pending}' <> '1'
      or filtered#>>'{counts,expired}' <> (case when city_slug = 'bengaluru' then '1' else '0' end)
      or filtered#>>'{counts,approved}' <> (case when city_slug = 'hyderabad' then '1' else '0' end)
      or filtered->'available_cities' is distinct from legacy->'available_cities'
    then raise exception 'City scope is incorrect for %: %', city_slug, filtered;
    end if;
  end loop;

  filtered := public.list_curation_v2('{"city":"pune","platform":"reddit","flag":"broker","q":"manual"}');
  if filtered->'items' <> '[]'
    or filtered->'available_cities' <> '[{"city":"bengaluru","count":1}]'
    or filtered->'available_platforms' <> '[{"platform":"direct","count":1}]'
    or filtered->'available_flags' <> '[]'
  then raise exception 'Facets do not honor the other filters: %', filtered;
  end if;

  first_page := public.list_curation_v2('{"status":"all","city":"bengaluru","limit":1}');
  next_page := public.list_curation_v2(jsonb_build_object(
    'status', 'all', 'city', 'bengaluru', 'limit', 1, 'cursor', first_page->'next_cursor'
  ));
  if first_page#>>'{counts,filtered_total}' <> '2' or next_page#>>'{items,0,city}' <> 'bengaluru'
    or next_page#>>'{items,0,id}' is not distinct from first_page#>>'{items,0,id}'
    or next_page->'next_cursor' <> 'null' or next_page->'available_cities' is distinct from '[]'::jsonb
    or next_page->'counts' is distinct from 'null'::jsonb
  then raise exception 'Cursor lost the city filter or recomputed facets';
  end if;

  if public.list_curation_v2('{"city":"hyderabad","show_test":true}')#>>'{counts,pending}' <> '2' then
    raise exception 'Show test data did not add the Hyderabad fixture';
  end if;

  filtered := public.curator_incomplete_ingest(false, 'bengaluru');
  if filtered#>>'{items,0,city}' is distinct from 'bengaluru'
    or filtered#>>'{filtered_total}' <> '1'
    or filtered->'available_cities' <> '[{"city":"pune","count":101},{"city":"bengaluru","count":1},{"city":"hyderabad","count":1}]'
    or jsonb_array_length(public.curator_incomplete_ingest()) <> 20
    or public.curator_incomplete_ingest(false) is distinct from public.curator_incomplete_ingest(false, null)->'items'
  then raise exception 'Incomplete filtering must precede the limit and preserve legacy calls: %', filtered;
  end if;

  filtered := public.dev_listing_report_queue(false, 'hyderabad');
  if filtered#>>'{items,0,city}' is distinct from 'hyderabad'
    or filtered#>>'{filtered_total}' <> '1'
    or filtered->'available_cities' is distinct from legacy->'available_cities'
    or jsonb_array_length(public.dev_listing_report_queue()) <> 3
    or public.dev_listing_report_queue(false) is distinct from public.dev_listing_report_queue(false, null)->'items'
  then raise exception 'Reports did not respect city and legacy calls: %', filtered;
  end if;
end
$test$;

select set_config('request.jwt.claims', '{"sub":"ba000000-0000-4000-8000-000000000002"}', true);
do $test$
declare
  statement text;
begin
  foreach statement in array array[
    'select public.list_curation_v2()',
    'select public.curator_incomplete_ingest(false)',
    'select public.curator_incomplete_ingest(false, null)',
    'select public.dev_listing_report_queue(false)',
    'select public.dev_listing_report_queue(false, null)'
  ] loop
    begin
      execute statement;
      raise exception 'Non-curator could run %', statement;
    exception when insufficient_privilege then null;
    end;
  end loop;
end
$test$;

reset role;
do $test$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'public.list_curation_v2(jsonb)', 'public.curator_tab_counts(boolean,text)', 'public.curator_incomplete_ingest(boolean)',
    'public.curator_incomplete_ingest(boolean,text,text,text,integer,integer)', 'public.dev_listing_report_queue(boolean)',
    'public.dev_listing_report_queue(boolean,text,text)'
  ] loop
    if has_function_privilege('anon', function_signature, 'EXECUTE')
      or has_function_privilege('service_role', function_signature, 'EXECUTE')
      or not has_function_privilege('authenticated', function_signature, 'EXECUTE')
    then raise exception 'Unexpected grant on %', function_signature;
    end if;
  end loop;
end
$test$;

rollback;
