\set ON_ERROR_STOP on
begin;

create temp table live_city_fixtures as
select c.slug, l.id as locality_id, gen_random_uuid() as place_id, gen_random_uuid() as listing_id,
  gen_random_uuid() as version_id, l.representative_point as point
from private.cities c
cross join lateral (
  select id, representative_point from private.localities where city_id = c.id
    and name = case c.slug when 'pune' then 'Kharadi' else 'Whitefield' end
) l
where c.slug in ('pune', 'bengaluru');

insert into private.properties (id, locality_id, title, category, point, precision, is_public)
select place_id, locality_id, 'City integration PG', 'pg', point, 'approx_area', true
from live_city_fixtures;

insert into private.listings (id, locality_id, title, category, source_kind, point, precision, state, expires_at)
select listing_id, locality_id, 'City integration flat', 'flat', 'curated', point, 'approx_area', 'published',
  now() + interval '1 day'
from live_city_fixtures;

insert into private.contact_paths (listing_id, kind, source_url, source_access, verified_at)
select listing_id, 'source_url', 'https://rentmeup.in/property/details/99999999991/test-' || slug,
  'Public listing', now()
from live_city_fixtures;

update private.commute_versions set active = false where active and not is_demo;
insert into private.commute_versions (id, city_id, is_demo, provider, payload_hash, active)
select f.version_id, c.id, false, 'geoapify', 'fixture', true
from live_city_fixtures f join private.cities c on c.slug = f.slug;

insert into private.commute_estimates (version_id, locality_id, hub_id, direction, mode, seconds, distance_m)
select f.version_id, f.locality_id, h.id, 'home_to_office', 'car',
  case f.slug when 'pune' then 600 else 900 end, 1000
from live_city_fixtures f join private.cities c on c.slug = f.slug
join private.hubs h on h.city_id = c.id;

do $$
declare
  city record;
  extent jsonb;
  result jsonb;
  preview jsonb;
  other_point jsonb;
  hub_slug text;
  ref jsonb;
  society uuid;
  claimed jsonb;
  run_id uuid;
begin
  if (select count(*) from live_city_fixtures) <> 2 then raise exception 'Missing city fixtures'; end if;
  for city in select * from live_city_fixtures loop
    extent := case city.slug when 'pune' then '[73.45,18.15,74.44,19.14]'::jsonb
      else '[77.40,12.75,77.85,13.20]'::jsonb end;
    result := public.discover(jsonb_build_object('extent', extent));
    if not exists (select 1 from jsonb_array_elements(result->'pins') p where p->>'id' = city.place_id::text)
      or not exists (select 1 from jsonb_array_elements(result->'pins') p where p->>'id' = city.listing_id::text)
      or exists (select 1 from jsonb_array_elements(result->'pins') p join live_city_fixtures other
        on p->>'id' in (other.place_id::text, other.listing_id::text) where other.slug <> city.slug)
    then raise exception 'Unexpected catalog pin scope for %', city.slug; end if;

    ref := jsonb_build_object('kind', 'vacancy', 'id', city.listing_id);
    result := public.listing_commute_all_hubs(ref);
    if coalesce(jsonb_array_length(result->'hubs'), 0) <>
      (select count(*) from private.hubs h join private.cities c on c.id = h.city_id where c.slug = city.slug)
      or result->>'nearest_metro' is null
      or exists (select 1 from jsonb_each(result->'entries') entry
        where (entry.value#>>'{baseline,car_seconds}')::int is distinct from (case city.slug when 'pune' then 600 else 900 end))
    then raise exception 'Unexpected commute or metro scope for %', city.slug; end if;

    select h.slug into hub_slug from private.hubs h join private.cities c on c.id = h.city_id
      where c.slug = city.slug order by h.sort_order limit 1;
    result := public.commute_context(jsonb_build_array(ref), jsonb_build_object('kind', 'hub', 'slug', hub_slug));
    if (result->'entries'->('vacancy:' || city.listing_id::text)#>>'{baseline,car_seconds}')::int
      is distinct from (case city.slug when 'pune' then 600 else 900 end)
    then raise exception 'Unexpected commute baseline for %', city.slug; end if;
    if not exists (
      select 1 from jsonb_array_elements(public.ingest_localities(p_city => city.slug)) item
      where item->>'id' = city.locality_id::text
    ) then raise exception 'Missing ingest locality in %', city.slug; end if;

    society := public.ingest_cache_society(city.locality_id, 'Fixture Society', 'fixture society',
      extensions.st_x(city.point), extensions.st_y(city.point), 'geoapify', 1, false, city.slug);
    if public.ingest_lookup_society(city.locality_id, 'fixture society', city.slug)->>'id' is distinct from society::text
      or (public.ingest_lookup_society(city.locality_id, 'fixture society',
        case city.slug when 'pune' then 'bengaluru' else 'pune' end)->>'hit')::boolean
    then raise exception 'Society cache crossed cities'; end if;

    preview := jsonb_build_object('title', 'City integration room', 'category', 'room',
      'locality_id', city.locality_id,
      'point', jsonb_build_array(extensions.st_x(city.point), extensions.st_y(city.point)));
    perform private.validate_share_preview(preview);
    select jsonb_build_array(extensions.st_x(point), extensions.st_y(point)) into other_point
      from live_city_fixtures where slug <> city.slug;
    begin
      perform private.validate_share_preview(jsonb_set(preview, '{point}', other_point));
      raise exception 'Cross-city preview was accepted for %', city.slug;
    exception when invalid_parameter_value then
      null;
    end;
  end loop;

  if (select count(*) from jsonb_array_elements(public.city_summary()) summary_city
    where summary_city->>'slug' in ('pune','bengaluru') and (summary_city->>'public_enabled')::boolean
      and (summary_city->>'live_count')::integer >= 2) <> 2
  then raise exception 'City summary omitted live inventory'; end if;

  if (select count(*) from jsonb_array_elements(public.listings_needing_photos(30)) photo
    join live_city_fixtures f on photo->>'id' = f.listing_id::text
    where photo->>'source_origin' = 'rentmeup') <> 2
  then raise exception 'RentMeUp photos were omitted from the normal enrichment queue'; end if;

  if has_function_privilege('anon', 'public.ingest_rentmeup_bengaluru_candidates(uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.ingest_localities(text)', 'execute')
    or not has_table_privilege('gjh_ingest_writer', 'private.visible_vacancies', 'select')
    or not has_table_privilege('gjh_geo_reader', 'private.catalog_entries', 'select')
  then raise exception 'Catalog or ingest grants changed'; end if;

  insert into private.rentmeup_archive (
    source, external_id, city, canonical_url, title, raw_description, address, posted_at, photo_urls, json_ld
  ) values
    ('rentmeup','999991','bengaluru','https://rentmeup.in/property/details/999991/fresh-bengaluru',
      'Fresh archive fixture','', '{}', now() - interval '2 days', '{}', '{}'),
    ('rentmeup','999992','bengaluru','https://rentmeup.in/property/details/999992/stale-bengaluru',
      'Stale archive fixture','', '{}', now() - interval '28 days', '{}', '{}');
  claimed := public.ingest_claim_sources(true, array['rentmeup_bengaluru']);
  run_id := (claimed->0->>'run_id')::uuid;
  result := public.ingest_rentmeup_bengaluru_candidates(run_id);
  if claimed->0->>'city' is distinct from 'bengaluru'
    or jsonb_array_length(result) <> 1 or result->0->>'external_id' is distinct from '999991'
  then raise exception 'Archive promotion claim or date window is wrong'; end if;
  if public.ingest_claim_sources(true, array['rentmeup_bengaluru']) <> '[]'::jsonb then
    raise exception 'Duplicate promotion claim was issued';
  end if;
  insert into private.ingest_items (source_id, run_id, external_id)
  values ((claimed->0->>'source_id')::uuid, run_id, '999991');
  perform public.ingest_finish_run(run_id, 'ok', '{}');
  if public.ingest_rentmeup_bengaluru_candidates(run_id) <> '[]'::jsonb then
    raise exception 'Closed promotion lease can still read archive rows';
  end if;
  claimed := public.ingest_claim_sources(true, array['rentmeup_bengaluru']);
  if claimed->0->>'run_id' is null or
    public.ingest_rentmeup_bengaluru_candidates((claimed->0->>'run_id')::uuid) <> '[]'::jsonb then
    raise exception 'Promotion replay returned an already-ingested row';
  end if;
end
$$;

rollback;
