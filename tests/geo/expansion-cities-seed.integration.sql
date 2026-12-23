\set ON_ERROR_STOP on
begin;

create temporary table expansion_expected (
  slug text primary key, id uuid, west float8, south float8, east float8, north float8,
  localities integer, stations integer
);
insert into expansion_expected values
  ('mumbai',    '40000000-0000-4000-8000-000000000004', 72.75, 18.88, 73.25, 19.35, 77, 69),
  ('chennai',   '40000000-0000-4000-8000-000000000005', 80.02, 12.78, 80.35, 13.25, 70, 40),
  ('delhi_ncr', '40000000-0000-4000-8000-000000000006', 76.85, 28.35, 77.60, 28.88, 93, 69);

-- Compare existing cities with the Bengaluru alias qualification applied to the expected snapshot.
create temporary view city_seed_state as
select c.slug, jsonb_build_object(
  'city', to_jsonb(c),
  'localities', (select jsonb_agg(jsonb_set(to_jsonb(l), '{aliases}', to_jsonb(
    case when c.slug = 'bengaluru' and l.name = 'Indiranagar'
      then array_replace(l.aliases, 'JB Nagar', 'JB Nagar Bengaluru')
      else l.aliases end
  )) order by l.id) from private.localities l where l.city_id = c.id),
  'hubs', (select jsonb_agg(to_jsonb(h) order by h.id) from private.hubs h where h.city_id = c.id),
  'stations', (select jsonb_agg(to_jsonb(m) order by m.id) from private.metro_stations m where m.city_id = c.id),
  'routes', (select jsonb_agg(to_jsonb(r) order by r.locality_id) from private.locality_metro_routes r
    join private.localities l on l.id = r.locality_id where l.city_id = c.id)
) payload
from private.cities c;

create temporary table existing_seed as select * from city_seed_state where slug in ('pune', 'bengaluru', 'hyderabad');
\ir ../../supabase/migrations/20261224010000_seed_mumbai_chennai_delhi_ncr_geo.sql
create temporary table first_seed as select * from city_seed_state;
\ir ../../supabase/migrations/20261224010000_seed_mumbai_chennai_delhi_ncr_geo.sql

do $$
begin
  if exists ((table city_seed_state except table first_seed) union all
             (table first_seed except table city_seed_state))
  then raise exception 'Migration replay changed seed rows'; end if;
  if (select count(*) from existing_seed) <> 3 or exists (
    select * from existing_seed except select * from city_seed_state
  ) then raise exception 'An existing city seed changed'; end if;
  if exists (
    select from private.cities a join private.cities b on a.id < b.id
    where extensions.st_intersects(a.bounds, b.bounds)
  ) then raise exception 'City bounds overlap'; end if;
  if exists (
    with names as (
      select c.slug, l.id, trim(regexp_replace(lower(label), '[^[:alnum:]]+', ' ', 'g')) label
      from private.localities l join private.cities c on c.id = l.city_id
      cross join lateral unnest(array_prepend(l.name, l.aliases)) label
      where c.slug in ('pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr')
    )
    select from names group by label
    having count(distinct slug) > 1
      or (count(distinct id) > 1 and bool_or(slug in ('mumbai', 'chennai', 'delhi_ncr')))
      or (count(*) > 1 and bool_or(slug = 'mumbai'))
  ) then raise exception 'A locality label collides across seed cities or within an expansion city'; end if;
  if not exists (
    select from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = 'bengaluru' and l.name = 'Indiranagar' and 'JB Nagar Bengaluru' = any(l.aliases)
      and not ('JB Nagar' = any(l.aliases))
  ) then raise exception 'Bengaluru JB Nagar alias was not qualified'; end if;
  if exists (
    select from private.localities l join private.cities c on c.id = l.city_id
    where c.slug in ('pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr')
    group by c.slug having count(*) * 10 > 1000
  ) then raise exception 'A seed city exceeds the commute pair budget'; end if;
  raise notice 'PASS: replay, existing city isolation, bounds, unique locality labels and six-city pair budgets';
end
$$;

do $$
declare
  expected expansion_expected;
  bounds extensions.geometry;
  area private.localities;
  curator uuid := gen_random_uuid();
  source uuid;
  run uuid;
  posted timestamptz := now() - interval '1 day';
  url text;
  fixture_point jsonb;
  preview jsonb;
  item jsonb;
  published jsonb;
  listing uuid;
begin
  insert into auth.users (id, email) values (curator, 'expansion-ingest-fixture@example.invalid');
  insert into private.curator_roles (user_id) values (curator);

  for expected in select * from expansion_expected order by slug loop
    select c.bounds into bounds from private.cities c where c.id = expected.id
      and c.slug = expected.slug and not c.public_enabled;
    if extensions.st_equals(bounds,
      extensions.st_makeenvelope(expected.west, expected.south, expected.east, expected.north, 4326)) is not true
    then raise exception 'Missing, enabled or incorrect bounds for %', expected.slug; end if;
    if (select count(*) from private.localities where city_id = expected.id) <> expected.localities
      or (select count(*) from private.hubs where city_id = expected.id) <> 10
      or (select count(*) from private.metro_stations where city_id = expected.id) <> expected.stations
      or expected.localities * 10 > 1000
      or exists (
        select from (
          select representative_point point from private.localities where city_id = expected.id
          union all select point from private.hubs where city_id = expected.id
          union all select point from private.metro_stations where city_id = expected.id
        ) points where extensions.st_contains(bounds, point) is not true
      )
      or exists (
        select from private.localities where city_id = expected.id
        group by representative_point having count(*) > 1
      )
      or exists (
        select from private.metro_stations where city_id = expected.id
        group by point having count(*) > 1 or bool_and(is_operational) is not true
      )
    then raise exception 'Seed counts, pins, station status or pair budget failed for %', expected.slug; end if;

    select * into area from private.localities where city_id = expected.id order by name limit 1;
    insert into private.ingest_sources (city_id, kind, handle, label, enabled, cadence_minutes)
    values (expected.id, 'portal_search', expected.slug || '_seed_fixture', 'Expansion fixture', true, 15)
    returning id into source;
    url := 'https://www.nobroker.in/property/' || expected.slug || '-fixture/' || gen_random_uuid() || '/detail';
    fixture_point := jsonb_build_array(extensions.st_x(area.representative_point), extensions.st_y(area.representative_point));
    preview := jsonb_build_object(
      'title', 'Expansion slice 1 fixture', 'locality_id', area.id, 'category', 'flat', 'rent_basis', 'flat',
      'point', fixture_point, 'precision', 'approx_area', 'source_url', url, 'posted_on', private.kolkata_day(posted),
      'charges', '[{"type":"rent","state":"amount","due":"monthly","amount_inr":15000,"multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":false}]'::jsonb
    );

    set local role gjh_ingest_writer;
    if not exists (select from private.cities where id = expected.id)
      or (select count(*) from private.localities where city_id = expected.id) <> expected.localities
      or private.validate_share_preview(preview) is distinct from preview
    then raise exception 'Ingest writer could not read or validate %', expected.slug; end if;
    reset role;

    set local role service_role;
    if jsonb_array_length(public.ingest_localities(expected.slug)) is distinct from expected.localities
      or jsonb_array_length(public.commute_refresh_manifest(expected.slug)->'hubs') is distinct from 10
    then raise exception 'Service role could not load geo data for %', expected.slug; end if;
    select (leased->>'run_id')::uuid into run
    from jsonb_array_elements(public.ingest_claim_sources(true, array[expected.slug || '_seed_fixture'])) leased
    where leased->>'city' = expected.slug and leased->>'source_id' = source::text;
    if run is null then raise exception 'Could not claim source for %', expected.slug; end if;
    item := public.ingest_save_item(jsonb_build_object(
      'source_id', source, 'run_id', run, 'external_id', gen_random_uuid(), 'canonical_url', url,
      'raw_text', area.name || ' flat for rent. Rent 15000', 'posted_at', posted, 'stage', 'queued',
      'locality_id', area.id, 'category', 'flat', 'rent_inr', 15000,
      'point', fixture_point, 'precision', 'approx_area', 'preview', preview, 'would_auto_publish', true
    ));
    if item->>'stage' is distinct from 'queued' then raise exception 'Item did not queue: %', item; end if;
    published := public.ingest_auto_publish((item->>'id')::uuid);
    reset role;

    listing := (published->>'listing_id')::uuid;
    if not exists (
      select from private.listings where id = listing and locality_id = area.id and state = 'published'
    ) then raise exception 'Publication failed for %: %', expected.slug, published; end if;
    perform set_config('test.expansion_' || expected.slug, listing::text, true);
    raise notice 'PASS: % bounds, counts, ingest writer, claim, queue and publication', expected.slug;
  end loop;
end
$$;

do $$
declare
  expected expansion_expected;
  reader text;
  listing jsonb;
  summary jsonb;
  extent jsonb;
begin
  for expected in select * from expansion_expected loop
    set local role gjh_geo_reader;
    if exists (select from private.cities where id = expected.id)
      or exists (select from private.localities where city_id = expected.id)
      or exists (select from private.hubs where city_id = expected.id)
      or exists (select from private.metro_stations where city_id = expected.id)
    then raise exception 'Public geo role can read %', expected.slug; end if;
    reset role;

    listing := jsonb_build_object('kind', 'vacancy', 'id', current_setting('test.expansion_' || expected.slug));
    extent := jsonb_build_object('category', 'flat', 'extent',
      jsonb_build_array(expected.west, expected.south, expected.east, expected.north));
    foreach reader in array array['anon', 'authenticated'] loop
      execute format('set local role %I', reader);
      select value into summary from jsonb_array_elements(public.city_summary()) where value->>'slug' = replace(expected.slug, '_', '-');
      if summary->'public_enabled' is distinct from 'false'::jsonb
        or summary->'live_count' is distinct from '0'::jsonb
        or public.discover(extent)->'cards' is distinct from '[]'::jsonb
        or public.listing_detail(listing) is not null
        or public.listing_commute_all_hubs(listing) is not null
        or has_function_privilege(current_user, 'public.ingest_localities(text)', 'execute')
        or has_function_privilege(current_user, 'public.ingest_auto_publish(uuid)', 'execute')
      then raise exception 'Public role % can see % inventory or run ingest RPCs (summary %, discover %, detail %, commute %, ingest %, publish %)',
        reader, expected.slug, summary, public.discover(extent), public.listing_detail(listing) is not null,
        public.listing_commute_all_hubs(listing) is not null,
        has_function_privilege(current_user, 'public.ingest_localities(text)', 'execute'),
        has_function_privilege(current_user, 'public.ingest_auto_publish(uuid)', 'execute');
      end if;
      reset role;
    end loop;
    raise notice 'PASS: % public geo, anon and authenticated visibility', expected.slug;
  end loop;
end
$$;

-- Flip the flag inside the rollback-only fixture to exercise the existing metro fallback.
update private.cities set public_enabled = true where id in (select id from expansion_expected);
do $$
declare
  expected expansion_expected;
  listing jsonb;
  commutes jsonb;
  summary jsonb;
begin
  for expected in select * from expansion_expected loop
    listing := jsonb_build_object('kind', 'vacancy', 'id', current_setting('test.expansion_' || expected.slug));
    set local role anon;
    commutes := public.listing_commute_all_hubs(listing);
    select value into summary from jsonb_array_elements(public.city_summary())
      where value->>'slug' = replace(expected.slug, '_', '-');
    if public.listing_detail(listing) is null
      or summary->'public_enabled' is distinct from 'true'::jsonb
      or summary->'live_count' is distinct from '1'::jsonb
      or jsonb_array_length(commutes->'hubs') is distinct from 10
      or commutes->'nearest_metro'->>'distance_kind' is distinct from 'straight_line'
    then raise exception 'Public flag or nearest metro fallback failed for %: %', expected.slug, commutes; end if;
    reset role;
  end loop;
  raise notice 'PASS: rollback-only public activation and straight-line metro fallback';
end
$$;
rollback;
