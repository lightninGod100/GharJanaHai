-- Run on a development database. All fixtures are rolled back.
begin;

insert into private.listings (id, locality_id, title, category, furnishing, source_kind, point, precision, state, expires_at)
select
  md5('discover-filter-test-' || fixture.title)::uuid,
  (select l.id from private.localities l join private.cities c on c.id = l.city_id where c.slug = 'pune' order by l.id limit 1),
  fixture.title, fixture.category::private.catalog_category, fixture.furnishing::private.furnishing,
  'curated', extensions.st_setsrid(extensions.st_makepoint(73.70015, 18.40015), 4326),
  'approx_area', 'published', now() + interval '1 day'
from (values ('Test furnished room', 'room', 'furnished'), ('Test unstated flat', 'flat', null),
             ('Test unfurnished flat', 'flat', 'unfurnished'), ('Test unstated PG', 'pg', null))
  as fixture(title, category, furnishing);

insert into private.contact_paths (listing_id, kind, source_url, verified_at)
select md5('discover-filter-test-' || title)::uuid, 'source_url',
  'https://example.com/discover-filter-test/' || replace(lower(title), ' ', '-'), now()
from (values ('Test furnished room'), ('Test unstated flat'), ('Test unfurnished flat'), ('Test unstated PG')) as fixture(title);

set local role anon;
do $$
declare
  query jsonb := '{"extent":[73.7001,18.4001,73.7002,18.4002]}';
  combined jsonb := query || '{"categories":["room","flat"],"filters":{"furnishing":["furnished","unknown"]}}'::jsonb;
  legacy jsonb := query || '{"category":"room","filters":{"furnishing":"furnished"}}'::jsonb;
  response jsonb;
  cursor_value jsonb;
  invalid jsonb;
begin
  response := public.discover(legacy);
  if response->>'total_vacancies' <> '1' or response->'cards'->0->>'title' <> 'Test furnished room' then
    raise exception 'Legacy scalar filters did not return the furnished room';
  end if;
  if public.discover(query || '{"filters":{"furnishing":"unknown"}}'::jsonb)->>'total_vacancies' <> '2' then
    raise exception 'Scalar unknown did not match both unstated listings';
  end if;
  response := public.discover(combined || '{"page_size":1}'::jsonb);
  if response->>'total_vacancies' <> '2' or jsonb_array_length(response->'pins') <> 2
    or exists (select 1 from jsonb_array_elements(response->'pins') pin where pin->>'category' = 'pg')
    or not (response->'pins' @> '[{"title":"Test furnished room"},{"title":"Test unstated flat"}]'::jsonb)
  then raise exception 'Combined category and furnishing filters returned the wrong listings'; end if;

  cursor_value := response->'next_cursor';
  if jsonb_array_length(public.discover(combined || jsonb_build_object('cursor', cursor_value))->'cards') <> 1 then
    raise exception 'Combined filters did not paginate';
  end if;

  foreach invalid in array array[
    '{"categories":null}', '{"categories":"room"}', '{"categories":[]}', '{"categories":["room","room"]}',
    '{"categories":["room","flat","pg","invalid"]}', '{"categories":[null]}', '{"categories":["invalid"]}',
    '{"filters":{"furnishing":[]}}', '{"filters":{"furnishing":[null]}}', '{"filters":{"furnishing":[1]}}',
    '{"filters":{"furnishing":["invalid"]}}', '{"filters":{"furnishing":null}}',
    '{"filters":{"furnishing":{"unknown":true}}}'
  ]::jsonb[]
  loop
    begin
      perform public.discover(query || invalid);
      raise exception 'Invalid filter was accepted: %', invalid;
    exception when invalid_parameter_value then
      null;
    end;
  end loop;

  begin
    perform public.discover(combined || jsonb_build_object('cursor', cursor_value, 'categories', '["room","pg"]'::jsonb));
    raise exception 'Cursor was accepted for a different category selection';
  exception when invalid_parameter_value then
    null;
  end;
end
$$;

rollback;
