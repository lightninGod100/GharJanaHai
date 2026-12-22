-- Existing geo imports and route matrices belong to Pune.
alter table private.cities add column bounds extensions.geometry(Polygon,4326);
update private.cities
set bounds = extensions.st_makeenvelope(73.59,18.35,74.16,18.76,4326)
where slug = 'pune';

alter table private.commute_versions add column city_id uuid references private.cities(id);
update private.commute_versions set city_id = (select id from private.cities where slug = 'pune');
alter table private.commute_versions alter column city_id set not null;
drop index private.commute_one_active_per_scope;
create unique index commute_one_active_per_scope on private.commute_versions(city_id,is_demo) where active;

alter table private.pois add column city_id uuid references private.cities(id);
update private.pois set city_id = (select id from private.cities where slug = 'pune');
alter table private.pois alter column city_id set not null;
create index pois_city_idx on private.pois(city_id,is_demo);

alter table private.metro_stations drop constraint metro_stations_line_check,
  add constraint metro_stations_line_check check (line in (
    'Purple Line', 'Aqua Line', 'Purple & Aqua Line', 'Green Line', 'Yellow Line', 'Pink Line',
    'Purple & Green Line', 'Green & Yellow Line', 'Yellow & Pink Line'
  ));

-- Validate the complete matrix before switching the active version.
create function private.publish_city_commutes(p_city text, p_version uuid, p_demo boolean, p_provider text, p_rows jsonb)
returns uuid language plpgsql volatile set search_path = '' as $$
declare
  v_city uuid;
  old_version private.commute_versions;
  fingerprint text;
begin
  if p_version is null or p_demo is null or jsonb_typeof(p_rows) is distinct from 'array'
    or length(coalesce(p_provider,'')) not between 1 and 64
    or (p_demo and p_provider not in ('synthetic-test','synthetic-dev'))
    or (not p_demo and p_provider <> 'geoapify')
  then raise exception using errcode = '22023', message = 'Invalid route matrix metadata'; end if;
  if jsonb_array_length(p_rows) not between 1 and 10000 then
    raise exception using errcode = '22023', message = 'Invalid route matrix size';
  end if;

  select id into v_city from private.cities where slug = p_city;
  if v_city is null then
    raise exception using errcode = '22023', message = 'Unknown commute city';
  end if;

  perform pg_advisory_xact_lock(157298, case when p_demo then 1 else 2 end);
  fingerprint := md5(p_rows::text);
  select * into old_version from private.commute_versions where id = p_version;
  if found then
    if old_version.payload_hash = fingerprint and old_version.is_demo = p_demo
      and old_version.provider = p_provider and old_version.city_id = v_city then return p_version; end if;
    raise exception using errcode = '22023', message = 'Version already contains different route data';
  end if;

  insert into private.commute_versions(id, city_id, is_demo, provider, payload_hash)
  values (p_version, v_city, p_demo, p_provider, fingerprint);

  insert into private.commute_estimates(version_id, locality_id, hub_id, direction, mode, seconds, distance_m, peak_evidence)
  select p_version, i.locality_id, i.hub_id, i.direction, i.mode, i.seconds, i.distance_m, i.peak_evidence
  from jsonb_to_recordset(p_rows) as i(locality_id uuid, hub_id uuid, direction text, mode text,
    seconds integer, distance_m integer, peak_evidence jsonb);

  if exists (
    select 1 from private.commute_estimates e
    join private.localities l on l.id = e.locality_id
    join private.hubs h on h.id = e.hub_id
    where e.version_id = p_version and
      (l.city_id <> v_city or h.city_id <> v_city or l.representative_point is null)
  ) or exists (
    select 1 from private.localities l
    join private.hubs h on h.city_id = l.city_id
    cross join (values ('car'),('motorbike')) m(mode)
    where l.city_id = v_city and l.representative_point is not null and not exists (
      select 1 from private.commute_estimates e where e.version_id = p_version and e.locality_id = l.id
        and e.hub_id = h.id and e.mode = m.mode and e.direction = 'home_to_office'
    )
  ) then raise exception using errcode = '22023', message = 'Matrix must cover all configured city routes and modes'; end if;

  update private.commute_versions set active = false where city_id = v_city and is_demo = p_demo and active;
  update private.commute_versions set active = true where id = p_version;
  return p_version;
exception when unique_violation or check_violation or not_null_violation or foreign_key_violation then
  raise exception using errcode = '22023', message = 'Invalid, duplicate, or unknown matrix route';
end
$$;

create or replace function private.publish_commutes(p_version uuid, p_demo boolean, p_provider text, p_rows jsonb)
returns uuid language sql volatile set search_path = '' as $$
  select private.publish_city_commutes('pune', p_version, p_demo, p_provider, p_rows);
$$;

create or replace function private.refresh_entry_pois(p_kind text,p_id uuid,p_city uuid,p_point extensions.geometry,p_demo boolean)
returns void language plpgsql set search_path = '' as $$
begin
  delete from private.listing_pois where kind = p_kind and catalog_id = p_id;
  if not exists (select 1 from private.cities where id = p_city and bounds is not null) then return; end if;
  insert into private.listing_pois(kind,catalog_id,category,poi_id,distance_m)
  select distinct on (p.category) p_kind, p_id, p.category, p.id,
    round(extensions.st_distance(p.point::extensions.geography,p_point::extensions.geography))::integer
  from private.pois p
  where p.city_id = p_city and p.is_demo = p_demo
    and extensions.st_dwithin(p.point::extensions.geography,p_point::extensions.geography,2000)
  order by p.category, extensions.st_distance(p.point::extensions.geography,p_point::extensions.geography), p.id;
end
$$;

create function private.import_city_pois(p_city text, p_rows jsonb, p_demo boolean)
returns integer language plpgsql set search_path = '' as $$
declare
  v_city uuid;
  v_bounds extensions.geometry;
  count_rows integer;
  entry record;
begin
  if p_demo is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid amenity extract';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 10000 then
    raise exception using errcode = '22023', message = 'Invalid amenity extract size';
  end if;
  select id, bounds into v_city, v_bounds from private.cities where slug = p_city;
  if v_bounds is null then
    raise exception using errcode = '22023', message = 'No approved amenity extract area for this city';
  end if;

  lock table private.listings, private.properties in share row exclusive mode;

  insert into private.pois(city_id,osm_type,osm_id,category,name,point,is_demo)
  select v_city,p.type,p.id,p.category,p.name,location.point,p_demo
  from jsonb_to_recordset(p_rows) as p(type text,id bigint,category text,name text,lng double precision,lat double precision)
  cross join lateral (values (
    extensions.st_setsrid(extensions.st_makepoint(p.lng,p.lat),4326)
  )) location(point)
  where extensions.st_covers(v_bounds, location.point)
  on conflict (osm_type,osm_id,is_demo) do update set
    category = excluded.category, name = excluded.name, point = excluded.point
  where pois.city_id = excluded.city_id;
  get diagnostics count_rows = row_count;
  if count_rows <> jsonb_array_length(p_rows) then
    raise exception using errcode = '22023', message = 'Amenity point is outside the approved extract area or its OSM identity belongs to another city';
  end if;

  for entry in
    select 'vacancy' as kind, v.id, v.point, l.city_id from private.listings v
      join private.localities l on l.id = v.locality_id where l.city_id = v_city and v.is_demo = p_demo
    union all
    select 'place', v.id, v.point, l.city_id from private.properties v
      join private.localities l on l.id = v.locality_id where l.city_id = v_city and v.is_demo = p_demo
  loop perform private.refresh_entry_pois(entry.kind,entry.id,entry.city_id,entry.point,p_demo); end loop;
  return count_rows;
end
$$;

create or replace function private.import_pois(p_rows jsonb, p_demo boolean default false)
returns integer language sql volatile set search_path = '' as $$
  select private.import_city_pois('pune', p_rows, p_demo);
$$;

revoke all on function private.publish_city_commutes(text,uuid,boolean,text,jsonb),
  private.publish_commutes(uuid,boolean,text,jsonb), private.import_city_pois(text,jsonb,boolean),
  private.import_pois(jsonb,boolean), private.refresh_entry_pois(text,uuid,uuid,extensions.geometry,boolean)
  from public, anon, authenticated, service_role;

-- Replace the old RPC signatures to keep calls with omitted p_city unambiguous.
drop function public.commute_refresh_manifest();
drop function public.apply_commutes(uuid,text,jsonb);

create function public.commute_refresh_manifest(p_city text default 'pune')
returns jsonb language sql stable security definer set search_path = '' as $$
  with city as (
    select id from private.cities where slug = p_city
  )
  select jsonb_build_object(
    'localities', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'point', jsonb_build_array(
        extensions.st_x(l.representative_point), extensions.st_y(l.representative_point)
      )) order by l.id)
      from private.localities l join city on city.id = l.city_id
      where l.representative_point is not null
    ), '[]'::jsonb),
    'hubs', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'point', jsonb_build_array(
        extensions.st_x(h.point), extensions.st_y(h.point)
      )) order by h.id)
      from private.hubs h join city on city.id = h.city_id
    ), '[]'::jsonb)
  );
$$;

create function public.apply_commutes(p_version uuid, p_source text, p_routes jsonb, p_city text default 'pune')
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.publish_city_commutes(p_city, p_version, false, p_source, p_routes);
  return jsonb_array_length(p_routes);
end
$$;

revoke all on function public.commute_refresh_manifest(text), public.apply_commutes(uuid,text,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.commute_refresh_manifest(text), public.apply_commutes(uuid,text,jsonb,text)
  to service_role;

create or replace function private.catalog_commute_context(
  p_refs jsonb, p_destination jsonb, p_include_pois boolean, p_all_hubs boolean
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  office_id uuid;
  destination_point extensions.geometry;
  destination_kind text;
  hub_rows jsonb;
  result jsonb;
begin
  if jsonb_typeof(p_refs) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Catalog references must be an array';
  end if;
  if jsonb_array_length(p_refs) > 250 or exists (
    select 1 from jsonb_array_elements(p_refs) r
    where case when jsonb_typeof(r) <> 'object' then true else (r - array['kind','id']) <> '{}'::jsonb
      or coalesce(r->>'kind','') not in ('vacancy','place')
      or coalesce(r->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    end
  ) then raise exception using errcode = '22023', message = 'Invalid catalog references'; end if;

  if p_destination is not null and p_destination <> 'null'::jsonb then
    if jsonb_typeof(p_destination) <> 'object' then
      raise exception using errcode = '22023', message = 'Invalid destination';
    end if;
    destination_kind := p_destination->>'kind';
    if destination_kind = 'hub' and (p_destination - array['kind','slug']) = '{}'::jsonb then
      select h.id,h.point into office_id,destination_point from private.hubs h join private.cities c on c.id = h.city_id
      where c.slug = 'pune' and c.public_enabled and h.slug = p_destination->>'slug';
      if office_id is null then raise exception using errcode = '22023', message = 'Unknown Pune office'; end if;
    elsif destination_kind = 'custom' and (p_destination - array['kind','point']) = '{}'::jsonb then
      destination_point := private.hunt_point(p_destination->'point');
      if destination_point is null then raise exception using errcode = '22023', message = 'Place a custom office pin'; end if;
    else raise exception using errcode = '22023', message = 'Invalid destination'; end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('slug', h.slug, 'name', h.name, 'point',
    jsonb_build_array(extensions.st_x(h.point),extensions.st_y(h.point))) order by h.sort_order),'[]'::jsonb)
    into hub_rows
  from private.hubs h join private.cities c on c.id=h.city_id where c.slug='pune' and c.public_enabled;

  select coalesce(jsonb_object_agg(e.kind || ':' || e.id::text,jsonb_build_object(
    'pois',coalesce(nearby.items,'[]'::jsonb),
    'nearest_metro', case
      when road_metro.name is not null then
        jsonb_build_object('name', road_metro.name, 'line', road_metro.line,
          'distance_m', road_metro.road_distance_m, 'distance_kind', 'road')
      when fallback_metro.name is not null then
        jsonb_build_object('name', fallback_metro.name, 'line', fallback_metro.line,
          'distance_m', fallback_metro.distance_m, 'distance_kind', 'straight_line')
      else null end
  ) || case when p_all_hubs then jsonb_build_object('entries', coalesce(commute.routes, '{}'::jsonb))
       else commute.routes->'' end),'{}'::jsonb) into result
  from (select distinct r->>'kind' as kind, (r->>'id')::uuid id from jsonb_array_elements(p_refs) r) requested
  join private.catalog_entries e on e.kind = requested.kind and e.id = requested.id
  join private.cities c on c.slug = 'pune' and c.public_enabled
  join private.localities l on l.city_id = c.id and l.name = e.locality
  left join private.commute_versions version on version.is_demo = e.is_demo and version.active and version.city_id = c.id
  left join lateral (
    select jsonb_object_agg(dest.slug, jsonb_build_object(
      'baseline', case when cache.car_seconds is not null or cache.motorbike_seconds is not null then
        jsonb_build_object('car_seconds',cache.car_seconds,'motorbike_seconds',cache.motorbike_seconds,
          'distance_m',cache.distance_m,'precision','locality','direction','home_to_office') end,
      'straight_line_m', line.distance_m,
      'distance_kind', case when line.distance_m is not null then 'straight_line' end,
      'peak_available', false,
      'is_demo', e.is_demo
    )) as routes
    from (
      select h.id, h.slug, h.point from private.hubs h where p_all_hubs and h.city_id = c.id
      union all
      select office_id, ''::text, destination_point where not p_all_hubs
    ) dest
    left join lateral (
      select max(route.seconds) filter (where route.mode = 'car') as car_seconds,
        max(route.seconds) filter (where route.mode = 'motorbike') as motorbike_seconds,
        coalesce(max(route.distance_m) filter (where route.mode = 'car'),
          max(route.distance_m) filter (where route.mode = 'motorbike')) as distance_m
      from private.commute_estimates route
      where route.version_id = version.id and route.locality_id = l.id and route.hub_id = dest.id
        and route.direction = 'home_to_office'
    ) cache on true
    cross join lateral (
      select case when dest.point is not null and cache.car_seconds is null and cache.motorbike_seconds is null
        then round(extensions.st_distance(e.point::extensions.geography, dest.point::extensions.geography))::integer
      end as distance_m
    ) line
  ) commute on true
  left join lateral (
    select jsonb_agg(jsonb_build_object('category', a.category, 'name', p.name, 'distance_m', a.distance_m,
      'distance_kind', 'straight_line') order by a.category) as items
    from private.listing_pois a join private.pois p on p.id = a.poi_id
    where p_include_pois and a.kind=e.kind and a.catalog_id=e.id
  ) nearby on true
  left join lateral (
    select m.name, m.line, r.road_distance_m
    from private.locality_metro_routes r
    join private.metro_stations m on m.id = r.station_id and m.is_operational
    where r.locality_id = l.id
    limit 1
  ) road_metro on true
  left join lateral (
    select m.name, m.line,
      round(extensions.st_distance(e.point::extensions.geography, m.point::extensions.geography))::integer as distance_m
    from private.metro_stations m
    where road_metro.name is null and m.city_id = c.id and m.is_operational
    order by extensions.st_distance(e.point::extensions.geography, m.point::extensions.geography), m.name
    limit 1
  ) fallback_metro on true;

  if p_all_hubs then
    -- The public all-hubs wrapper passes exactly one reference.
    select value into result from jsonb_each(result);
    if result is null then return null; end if;
    return result || jsonb_build_object('hubs', hub_rows);
  end if;
  return jsonb_build_object('hubs',hub_rows,'entries',result);
end
$$;

revoke all on function private.catalog_commute_context(jsonb,jsonb,boolean,boolean) from public, anon, authenticated, service_role;
grant execute on function private.catalog_commute_context(jsonb,jsonb,boolean,boolean) to gjh_geo_reader;
