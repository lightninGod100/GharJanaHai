\set ON_ERROR_STOP on
begin;

create temporary view city_seed_state as
select c.slug, jsonb_build_object(
  'city', to_jsonb(c),
  'localities', (select jsonb_agg(to_jsonb(l) order by l.id) from private.localities l where l.city_id = c.id),
  'hubs', (select jsonb_agg(to_jsonb(h) order by h.id) from private.hubs h where h.city_id = c.id),
  'stations', (select jsonb_agg(to_jsonb(m) order by m.id) from private.metro_stations m where m.city_id = c.id),
  'routes', (select jsonb_agg(to_jsonb(r) order by r.locality_id) from private.locality_metro_routes r
    join private.localities l on l.id = r.locality_id where l.city_id = c.id)
) as payload
from private.cities c
where c.slug in ('pune', 'bengaluru', 'hyderabad');

create temporary table existing_seeds as select * from city_seed_state where slug <> 'hyderabad';
\ir ../../supabase/migrations/20261223060000_seed_hyderabad_geo_and_metro.sql
create temporary table first_seed as select * from city_seed_state;
\ir ../../supabase/migrations/20261223060000_seed_hyderabad_geo_and_metro.sql

do $$
declare
  city constant uuid := '40000000-0000-4000-8000-000000000003';
  bounds extensions.geometry;
  area private.localities;
  curator uuid := gen_random_uuid();
  source uuid;
  run uuid;
  society uuid;
  posted timestamptz := now() - interval '1 day';
  url text := 'https://www.nobroker.in/property/hyderabad-fixture/' || gen_random_uuid() || '/detail';
  point jsonb;
  preview jsonb;
  item jsonb;
  published jsonb;
  listing uuid;
begin
  if exists (select * from city_seed_state except select * from first_seed)
    or exists (select * from first_seed except select * from city_seed_state)
    or exists (select * from city_seed_state where slug <> 'hyderabad' except select * from existing_seeds)
    or (select count(*) from existing_seeds) <> 2
  then raise exception 'Migration replay or Pune and Bengaluru isolation failed'; end if;

  select c.bounds into bounds from private.cities c where c.id = city and c.slug = 'hyderabad' and not c.public_enabled;
  if bounds is null or not extensions.st_isvalid(bounds)
    or (select count(*) from private.localities l where l.city_id = city
      and extensions.st_covers(bounds, l.representative_point) and cardinality(l.aliases) >= 2) <> 85
    or (select count(*) from private.hubs h where h.city_id = city and extensions.st_covers(bounds, h.point)) <> 10
    or (select count(*) from private.metro_stations m where m.city_id = city
      and m.is_operational and extensions.st_covers(bounds, m.point)) <> 57
    or (select count(*) from private.metro_stations where city_id = city and line like '%Red%') <> 27
    or (select count(*) from private.metro_stations where city_id = city and line like '%Blue%') <> 23
    or (select count(*) from private.metro_stations where city_id = city and line like '%Green%') <> 10
    or (select count(*) from private.locality_metro_routes r
      join private.localities l on l.id = r.locality_id and l.city_id = city
      join private.metro_stations m on m.id = r.station_id and m.city_id = city
      where r.source = 'osrm' and r.road_distance_m > 0 and r.road_seconds > 0) <> 82
  then raise exception 'Hyderabad geography, metro or route counts are invalid'; end if;

  select * into strict area from private.localities l where l.city_id = city and l.name = 'Gachibowli';
  point := jsonb_build_array(extensions.st_x(area.representative_point), extensions.st_y(area.representative_point));
  insert into auth.users (id, email) values (curator, 'hyderabad-ingest-fixture@example.invalid');
  insert into private.curator_roles (user_id) values (curator);
  insert into private.ingest_sources (city_id, kind, handle, label, enabled, cadence_minutes)
  values (city, 'portal_search', 'hyderabad_slice1_fixture', 'Hyderabad test source', true, 15)
  returning id into source;

  preview := jsonb_build_object(
    'title', 'Hyderabad slice 1 fixture', 'locality_id', area.id, 'category', 'flat', 'rent_basis', 'flat',
    'point', point, 'precision', 'approx_area', 'source_url', url, 'posted_on', private.kolkata_day(posted),
    'charges', '[{"type":"rent","state":"amount","due":"monthly","amount_inr":15000,"multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":false}]'::jsonb
  );

  begin
    perform private.validate_share_preview(preview);
    raise exception 'Manual validation accepted a disabled city';
  exception when invalid_parameter_value then null;
  end;

  set local role gjh_ingest_writer;
  if not exists (select 1 from private.cities where id = city)
    or (select count(*) from private.localities l where l.city_id = city) <> 85
    or private.validate_share_preview(preview) is distinct from preview
  then raise exception 'Ingest writer could not read or validate Hyderabad'; end if;
  reset role;

  set local role service_role;
  if jsonb_array_length(public.ingest_localities('hyderabad')) <> 85
    or public.ingest_localities() is distinct from public.ingest_localities('pune')
    or public.ingest_localities('bengaluru') @> jsonb_build_array(jsonb_build_object('id', area.id))
    or jsonb_array_length(public.commute_refresh_manifest('hyderabad')->'hubs') <> 10
  then raise exception 'Service role geo RPCs returned invalid city scope'; end if;

  select (leased->>'run_id')::uuid into run
  from jsonb_array_elements(public.ingest_claim_sources(true, array['hyderabad_slice1_fixture'])) leased
  where leased->>'city' = 'hyderabad' and leased->>'source_id' = source::text;
  if run is null then raise exception 'Service role could not lease a Hyderabad source'; end if;

  society := public.ingest_cache_society(area.id, 'Hyderabad fixture society', 'hyderabad fixture society',
    (point->>0)::double precision, (point->>1)::double precision, 'geoapify', 0.95, false, 'hyderabad');
  if public.ingest_lookup_society(area.id, 'hyderabad fixture society', 'hyderabad')->>'id' is distinct from society::text
    or public.ingest_lookup_society(area.id, 'hyderabad fixture society', 'pune')->'hit' is distinct from 'false'::jsonb
  then raise exception 'Society cache failed or crossed city scope'; end if;

  item := public.ingest_save_item(jsonb_build_object(
    'source_id', source, 'run_id', run, 'external_id', gen_random_uuid(), 'canonical_url', url,
    'raw_text', 'Gachibowli flat for rent. Rent 15000', 'posted_at', posted, 'stage', 'queued',
    'locality_id', area.id, 'society_id', society, 'category', 'flat', 'rent_inr', 15000,
    'point', point, 'precision', 'approx_area', 'preview', preview, 'would_auto_publish', true
  ));
  if item->>'stage' is distinct from 'queued' then raise exception 'Hyderabad item did not queue: %', item; end if;
  published := public.ingest_auto_publish((item->>'id')::uuid);
  reset role;

  listing := (published->>'listing_id')::uuid;
  if not exists (select 1 from private.listings where id = listing and locality_id = area.id and state = 'published') then
    raise exception 'Hyderabad publication failed: %', published;
  end if;
  perform set_config('test.hyderabad_listing', listing::text, true);
end
$$;

set local role gjh_geo_reader;
do $$
begin
  if exists (select 1 from private.cities where slug = 'hyderabad')
    or exists (select 1 from private.localities where city_id = '40000000-0000-4000-8000-000000000003')
    or exists (select 1 from private.hubs where city_id = '40000000-0000-4000-8000-000000000003')
    or exists (select 1 from private.metro_stations where city_id = '40000000-0000-4000-8000-000000000003')
  then raise exception 'Public geo role can read disabled Hyderabad data'; end if;
end
$$;
reset role;

do $$
declare
  reader text;
  listing jsonb := jsonb_build_object('kind', 'vacancy', 'id', current_setting('test.hyderabad_listing'));
  area jsonb := '{"extent":[78.15,17.20,78.73,17.65],"category":"flat"}';
  summary jsonb;
begin
  foreach reader in array array['anon', 'authenticated'] loop
    execute format('set local role %I', reader);
    select value into summary from jsonb_array_elements(public.city_summary()) where value->>'slug' = 'hyderabad';
    if summary->'public_enabled' is distinct from 'false'::jsonb
      or summary->'live_count' is distinct from '0'::jsonb
      or public.discover(area)->'cards' is distinct from '[]'::jsonb
      or public.listing_detail(listing) is not null
      or public.listing_commute_all_hubs(listing) is not null
      or has_function_privilege(current_user, 'public.ingest_localities(text)', 'execute')
      or has_function_privilege(current_user, 'public.ingest_auto_publish(uuid)', 'execute')
    then raise exception 'Public role % can see Hyderabad inventory or execute ingest RPCs', reader; end if;
    reset role;
  end loop;
end
$$;

-- Enable only inside this rollback-only test to confirm that the city flag gates the published fixture.
update private.cities set public_enabled = true where slug = 'hyderabad';
set local role anon;
do $$
declare
  listing jsonb := jsonb_build_object('kind', 'vacancy', 'id', current_setting('test.hyderabad_listing'));
begin
  if public.listing_detail(listing) is null
    or jsonb_array_length(public.listing_commute_all_hubs(listing)->'hubs') is distinct from 10
  then raise exception 'Publishing the city did not reveal the fixture and its Hyderabad hubs'; end if;
end
$$;
reset role;
rollback;
