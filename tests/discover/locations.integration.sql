-- Run on a development database. All fixtures are rolled back.
begin;

insert into private.localities (id, city_id, name)
select md5('discover-location-test-' || fixture.name)::uuid, id, fixture.name
from private.cities cross join (values ('Wakad Discover Test'), ('Neutral Discover Test')) as fixture(name)
where slug = 'pune';

insert into private.listings (id, locality_id, title, category, source_kind, point, precision, state, expires_at)
select md5('discover-location-test-' || title)::uuid,
  md5('discover-location-test-' || case when title = 'Discover Baner room'
    then 'Neutral Discover Test' else 'Wakad Discover Test' end)::uuid,
  title, 'room', 'curated', extensions.st_setsrid(extensions.st_makepoint(73.70025, 18.40025), 4326),
  'approx_area', 'published', now() + interval '1 day'
from (values ('Discover Baner room'), ('Discover Uppal room'), ('Discover Puppalaguda room'),
  ('Discover Boduppal room'), ('Discover Jayanagar room'), ('Discover Vijayanagar room'),
  ('Discover T Nagar room'), ('Discover Besant Nagar room'), ('Discover Hinjewadi Phase 2 room'),
  ('Discover Wadgaon room'), ('Discover NIBM room')) as fixture(title);

insert into private.contact_paths (listing_id, kind, source_url, verified_at)
select id, 'source_url', 'https://t.me/discover_fixture/' || fixture_number, now()
from (
  select id, row_number() over (order by id) as fixture_number from private.listings
  where locality_id in (md5('discover-location-test-Wakad Discover Test')::uuid,
    md5('discover-location-test-Neutral Discover Test')::uuid)
) as fixtures;

insert into private.ingest_sources (id, kind, handle, label)
values (md5('discover-location-test-source')::uuid, 'chrome_push', 'discover-location-test', 'Discover test');

insert into private.ingest_items (source_id, external_id, canonical_url, phone_hashes)
select md5('discover-location-test-source')::uuid, listing.title, contact.source_url,
  case when listing.title = 'Discover Baner room' then array['fixture-phone-hash'] else array[]::text[] end
from private.listings listing join private.contact_paths contact on contact.listing_id = listing.id
where listing.id in (md5('discover-location-test-Discover Baner room')::uuid,
  md5('discover-location-test-Discover Uppal room')::uuid);

insert into private.properties (locality_id, title, point, precision, is_public)
values (md5('discover-location-test-Wakad Discover Test')::uuid, 'Discover directory PG',
  extensions.st_setsrid(extensions.st_makepoint(73.70025, 18.40025), 4326), 'approx_area', true);

set local role anon;
do $$
declare
  query jsonb := '{"extent":[73.7002,18.4002,73.7003,18.4003]}';
  location_query jsonb := query || '{"filters":{"locations":["Baner"," BANER! ","..."]}}'::jsonb;
  response jsonb;
  first_page jsonb;
  cursor_value jsonb;
  fixture record;
  invalid jsonb;
begin
  for fixture in select * from (values
    ('uppal', 'Discover Uppal room'),
    ('jayanagar', 'Discover Jayanagar room'),
    ('t nagar', 'Discover T Nagar room'),
    ('Hinjawadi Ph 2', 'Discover Hinjewadi Phase 2 room'),
    ('Vadgaon', 'Discover Wadgaon room'),
    ('NIBM Road', 'Discover NIBM room')
  ) as cases(term, title) loop
    response := public.discover(query || jsonb_build_object('filters', jsonb_build_object('locations', array[fixture.term])));
    if response->>'total_vacancies' is distinct from '1'
      or response->>'total_places' is distinct from '0'
      or response->'cards'->0->>'title' is distinct from fixture.title
    then raise exception 'Unexpected location result for %: %', fixture.term, response; end if;
  end loop;

  response := public.discover(location_query);
  if response->>'total_vacancies' is distinct from '1'
    or response->'cards'->0->>'title' is distinct from 'Discover Baner room'
  then raise exception 'Duplicate and punctuation-only terms changed the result'; end if;

  response := public.discover(query || '{"filters":{"locations":["...","%_"]}}'::jsonb);
  if response->'pins' is distinct from public.discover(query)->'pins' then
    raise exception 'Punctuation-only terms should be ignored after normalization';
  end if;

  location_query := query || '{"filters":{"locations":["Baner","Wakad"]},"page_size":1}'::jsonb;
  first_page := public.discover(location_query);
  if first_page->>'total_vacancies' is distinct from '11'
    or first_page->>'total_places' is distinct from '1'
    or jsonb_array_length(first_page->'cards') <> 1
    or jsonb_array_length(first_page->'pins') <> 12
    or not (first_page->'pins' @> '[{"title":"Discover Baner room"},{"title":"Discover directory PG"}]'::jsonb)
  then raise exception 'Wrong first-page results for Baner or Wakad'; end if;

  cursor_value := first_page->'next_cursor';
  response := public.discover(location_query || jsonb_build_object('cursor', cursor_value));
  if cursor_value = 'null'::jsonb or jsonb_array_length(response->'cards') <> 1
    or response->'cards'->0->>'id' = first_page->'cards'->0->>'id'
    or response->>'total_vacancies' is not null or response->>'total_places' is not null
    or jsonb_array_length(response->'pins') <> 0
  then raise exception 'Location pagination did not return a new card'; end if;

  begin
    perform public.discover(location_query || jsonb_build_object('cursor', cursor_value,
      'filters', '{"locations":["Baner"]}'::jsonb));
    raise exception 'Cursor was accepted for a different location selection';
  exception when invalid_parameter_value then null;
  end;

  response := public.discover(query || '{"filters":{"locations":["Baner","Wakad"],"furnishing":["furnished","semi_furnished","unfurnished","unknown"]},"page_size":1}'::jsonb);
  if response->'pins' is distinct from first_page->'pins'
    or response->>'total_places' is distinct from '1'
    or response->>'total_vacancies' is distinct from '11'
  then raise exception 'All furnishing selections changed the results, including the directory PG'; end if;

  response := public.discover(query || '{"filters":{"locations":["Baner","Wakad"],"has_contact":true}}'::jsonb);
  if response->>'total_vacancies' is distinct from '1' or response->>'total_places' is distinct from '0'
    or response->'cards'->0->>'title' is distinct from 'Discover Baner room'
  then raise exception 'Contact filtering did not use the eligible ingest item'; end if;

  foreach invalid in array array[
    'null'::jsonb, '"Baner"', '{}', '[]', '[null]', '[1]', '[""]', '[" \t "]',
    jsonb_build_array(repeat('a', 121)),
    (select jsonb_agg('Baner'::text) from generate_series(1, 21))
  ] loop
    begin
      perform public.discover(query || jsonb_build_object('filters', jsonb_build_object('locations', invalid)));
      raise exception 'Invalid location filter was accepted: %', invalid;
    exception when invalid_parameter_value then null;
    end;
  end loop;
end
$$;

rollback;
