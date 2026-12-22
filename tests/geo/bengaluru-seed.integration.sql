-- Run with psql against disposable PostgreSQL/PostGIS after applying the migrations.
\set ON_ERROR_STOP on
begin;

-- Exercise pre-launch visibility even when the launch migration is installed.
update private.cities set public_enabled = false where slug = 'bengaluru';

create temporary view bengaluru_seed_state as
select jsonb_build_object(
  'city', to_jsonb(c),
  'localities', (select jsonb_agg(to_jsonb(l) order by l.id) from private.localities l where l.city_id = c.id),
  'hubs', (select jsonb_agg(to_jsonb(h) order by h.id) from private.hubs h where h.city_id = c.id),
  'stations', (select jsonb_agg(to_jsonb(m) order by m.id) from private.metro_stations m where m.city_id = c.id),
  'routes', (select jsonb_agg(to_jsonb(r) order by r.locality_id) from private.locality_metro_routes r
    join private.localities l on l.id = r.locality_id where l.city_id = c.id)
) as payload
from private.cities c where c.slug = 'bengaluru';

create temp table seed_before as select payload from bengaluru_seed_state;
\ir ../../supabase/migrations/20261222170000_seed_bengaluru_geo_and_metro.sql

do $$
declare
  pune uuid := (select id from private.cities where slug = 'pune');
  blr uuid := (select id from private.cities where slug = 'bengaluru');
  payload jsonb := (select state.payload from bengaluru_seed_state state);
  pune_version uuid := gen_random_uuid();
  blr_version uuid := gen_random_uuid();
  pune_listing uuid := gen_random_uuid();
  blr_listing uuid := '8233be77-4e3a-427c-94cc-618a7731dc40';
  pune_place uuid := gen_random_uuid();
  blr_place uuid := gen_random_uuid();
  pune_rows jsonb;
  blr_rows jsonb;
  pune_pois jsonb;
  blr_pois jsonb;
  pune_links jsonb;
  pune_commutes jsonb;
begin
  if blr is null or payload is distinct from (select snapshot.payload from seed_before snapshot) then
    raise exception 'Bengaluru seed replay changed seeded rows';
  end if;
  if not exists (select 1 from private.cities where id = blr and not public_enabled
      and extensions.st_equals(bounds, extensions.st_makeenvelope(77.40,12.75,77.85,13.20,4326)))
    or (select count(*) from private.localities where city_id = blr and representative_point is not null) <> 84
    or (select count(*) from private.hubs where city_id = blr) <> 10
    or (select count(*) from private.metro_stations where city_id = blr and is_operational) <> 88
    or (select count(*) from private.locality_metro_routes r
        join private.localities l on l.id = r.locality_id
        join private.metro_stations m on m.id = r.station_id
        where l.city_id = blr and m.city_id = blr and m.is_operational and r.source = 'osrm') <> 80
  then raise exception 'Unexpected Bengaluru seed scope or counts'; end if;

  if not has_function_privilege('service_role', 'public.commute_refresh_manifest(text)', 'execute')
    or not has_function_privilege('service_role', 'public.apply_commutes(uuid,text,jsonb,text)', 'execute')
    or has_function_privilege('authenticated', 'public.commute_refresh_manifest(text)', 'execute')
    or has_function_privilege('authenticated', 'public.apply_commutes(uuid,text,jsonb,text)', 'execute')
    or has_function_privilege('service_role', 'private.publish_city_commutes(text,uuid,boolean,text,jsonb)', 'execute')
    or has_function_privilege('service_role', 'private.import_city_pois(text,jsonb,boolean)', 'execute')
  then raise exception 'Commute or POI function grants changed'; end if;

  select jsonb_agg(jsonb_build_object('locality_id', l.id, 'hub_id', h.id, 'direction', 'home_to_office',
    'mode', m.mode, 'seconds', 600, 'distance_m', 1000) order by l.id,h.id,m.mode)
    into pune_rows from private.localities l join private.hubs h on h.city_id = l.city_id
    cross join (values ('car'),('motorbike')) m(mode)
    where l.city_id = pune and l.representative_point is not null;

  select jsonb_agg(jsonb_build_object('locality_id', l.id, 'hub_id', h.id, 'direction', 'home_to_office',
    'mode', m.mode, 'seconds', 900, 'distance_m', 2000) order by l.id,h.id,m.mode)
    into blr_rows from private.localities l join private.hubs h on h.city_id = l.city_id
    cross join (values ('car'),('motorbike')) m(mode)
    where l.city_id = blr and l.representative_point is not null;

  perform private.publish_commutes(pune_version, false, 'geoapify', pune_rows);
  select jsonb_agg(to_jsonb(e) order by locality_id,hub_id,direction,mode) into pune_commutes
    from private.commute_estimates e where version_id = pune_version;
  if jsonb_array_length(public.commute_refresh_manifest('bengaluru')->'localities') is distinct from 84
    or jsonb_array_length(public.commute_refresh_manifest('bengaluru')->'hubs') is distinct from 10
    or public.commute_refresh_manifest() is distinct from public.commute_refresh_manifest('pune')
  then raise exception 'Operator manifest did not resolve the requested city'; end if;
  if public.apply_commutes(blr_version, 'geoapify', blr_rows, 'bengaluru') is distinct from 1680 then
    raise exception 'Bengaluru commute publication returned an unexpected route count';
  end if;
  if public.apply_commutes(blr_version, 'geoapify', blr_rows, 'bengaluru') is distinct from 1680 then
    raise exception 'Bengaluru commute replay returned an unexpected route count';
  end if;
  if not exists (select 1 from private.commute_versions where id = pune_version and city_id = pune and active)
    or not exists (select 1 from private.commute_versions where id = blr_version and city_id = blr and active)
    or (select jsonb_agg(to_jsonb(e) order by locality_id,hub_id,direction,mode)
        from private.commute_estimates e where version_id = pune_version) is distinct from pune_commutes
  then raise exception 'Commute refresh crossed city scopes or replay failed'; end if;

  begin
    perform private.publish_city_commutes('bengaluru', pune_version, false, 'geoapify', pune_rows);
    raise exception 'Commute replay accepted a different city';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.publish_city_commutes('bengaluru', gen_random_uuid(), false, 'geoapify',
      blr_rows || jsonb_build_array((pune_rows->0) || jsonb_build_object('hub_id', blr_rows->0->'hub_id')));
    raise exception 'Commutes accepted a Pune locality in a Bengaluru matrix';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.publish_city_commutes('bengaluru', gen_random_uuid(), false, 'geoapify',
      blr_rows || jsonb_build_array((blr_rows->0) || jsonb_build_object('hub_id', pune_rows->0->'hub_id')));
    raise exception 'Commutes accepted a Pune hub in a Bengaluru matrix';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.publish_city_commutes('bengaluru', gen_random_uuid(), false, 'geoapify', blr_rows - 0);
    raise exception 'Commutes accepted an incomplete Bengaluru matrix';
  exception when invalid_parameter_value then null;
  end;

  insert into private.listings (id,locality_id,title,category,source_kind,point,precision,state,expires_at)
    select case when city_id = pune then pune_listing else blr_listing end, id, 'City scope fixture',
      'flat', 'curated', representative_point, 'approx_area', 'published', now() + interval '1 day'
    from private.localities where (city_id = pune and name = 'Kharadi') or (city_id = blr and name = 'Whitefield');

  insert into private.properties (id,locality_id,title,point,precision,is_public)
    select case when city_id = pune then pune_place else blr_place end, id, 'City scope place',
      representative_point, 'approx_area', true
    from private.localities where (city_id = pune and name = 'Kharadi') or (city_id = blr and name = 'Whitefield');

  select jsonb_build_array(jsonb_build_object('type','node','id',900000000001,'category','market',
    'name','Pune test market','lng',extensions.st_x(point),'lat',extensions.st_y(point)))
    into pune_pois from private.listings where id = pune_listing;
  select jsonb_build_array(jsonb_build_object('type','node','id',900000000002,'category','market',
    'name','Bengaluru test market','lng',extensions.st_x(point),'lat',extensions.st_y(point)))
    into blr_pois from private.listings where id = blr_listing;

  perform private.import_pois(pune_pois);
  select jsonb_agg(to_jsonb(lp) order by kind,catalog_id,category) into pune_links
    from private.listing_pois lp where catalog_id in (pune_listing,pune_place);
  if jsonb_array_length(pune_links) is distinct from 2 then raise exception 'Missing Pune POI fixtures'; end if;
  perform private.import_city_pois('bengaluru', blr_pois, false);
  begin
    perform private.import_city_pois('bengaluru', blr_pois || pune_pois, false);
    raise exception 'POIs accepted mixed city coordinates';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform private.import_city_pois('bengaluru',
      jsonb_build_array((blr_pois->0) || jsonb_build_object('id',900000000001)), false);
    raise exception 'Bengaluru import overwrote a Pune OSM identity';
  exception when invalid_parameter_value then null;
  end;
  if (select jsonb_agg(to_jsonb(lp) order by kind,catalog_id,category)
      from private.listing_pois lp where catalog_id in (pune_listing,pune_place)) is distinct from pune_links
    or (select count(*) from private.listing_pois lp join private.pois p on p.id = lp.poi_id
        where lp.catalog_id in (blr_listing,blr_place) and p.city_id = blr) <> 2
  then raise exception 'POI import changed Pune links or failed to link Bengaluru entries'; end if;

  perform private.rentmeup_archive_upsert('[{"external_id":"99999999991","city":"bangalore",
    "canonical_url":"https://rentmeup.in/rent-detail/99999999991","title":"Archive fixture",
    "raw_description":"","address":{},"photo_urls":[],"json_ld":{}}]');
  perform public.join_waitlist(repeat('a',64), 'bangalore', 'flat', 'email', 'blr-alias@example.invalid');
  perform public.join_waitlist(repeat('a',64), 'bengaluru', 'flat', 'email', 'blr-canonical@example.invalid');
  if (select city from private.rentmeup_archive where source = 'rentmeup' and external_id = '99999999991')
      is distinct from 'bengaluru'
    or (select count(*) from private.waitlist where city = 'bengaluru'
        and contact in ('blr-alias@example.invalid','blr-canonical@example.invalid')) <> 2
  then raise exception 'Legacy city input did not write the canonical slug'; end if;
end
$$;

set local role anon;
do $$
declare
  summary jsonb;
  discovery jsonb;
  hubs jsonb;
  blr_ref jsonb := '{"kind":"vacancy","id":"8233be77-4e3a-427c-94cc-618a7731dc40"}';
begin
  select value into summary from jsonb_array_elements(public.city_summary()) where value->>'slug' = 'bengaluru';
  discovery := public.discover('{"extent":[77.40,12.75,77.85,13.20],"category":"flat"}');
  hubs := public.commute_context(jsonb_build_array(blr_ref), null);
  if summary->'public_enabled' is distinct from 'false'::jsonb
    or summary->'live_count' is distinct from '0'::jsonb
    or discovery->'cards' is distinct from '[]'::jsonb or discovery->'pins' is distinct from '[]'::jsonb
    or jsonb_array_length(hubs->'hubs') is distinct from 9
    or exists (
      select 1 from jsonb_array_elements(hubs->'hubs') h
      where not ((h->'point'->>0)::numeric between 73.59 and 74.16
           and (h->'point'->>1)::numeric between 18.35 and 18.76)
    )
    or hubs->'entries' is distinct from '{}'::jsonb
    or public.listing_commute_all_hubs(blr_ref) is not null
    or has_function_privilege(current_user, 'public.commute_refresh_manifest(text)', 'execute')
    or has_function_privilege(current_user, 'public.apply_commutes(uuid,text,jsonb,text)', 'execute')
  then raise exception 'Anonymous RPCs exposed disabled Bengaluru data or write access'; end if;
end
$$;
reset role;
rollback;
