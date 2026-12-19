create table if not exists private.locality_metro_routes (
  locality_id uuid primary key references private.localities(id) on delete cascade,
  station_id uuid not null references private.metro_stations(id) on delete cascade,
  road_distance_m integer not null check (road_distance_m >= 0),
  road_seconds integer not null check (road_seconds >= 0),
  source text not null default 'osrm'
);

insert into private.locality_metro_routes (locality_id, station_id, road_distance_m, road_seconds, source)
select l.id, m.id, v.road_distance_m, v.road_seconds, 'osrm'
from (values
  ('Akurdi', 'PCMC', 5539, 394),
  ('Aundh', 'Bopodi', 3517, 259),
  ('Balewadi', 'Range Hill', 10160, 750),
  ('Baner', 'Range Hill', 7587, 550),
  ('Bavdhan', 'Vanaz', 3721, 301),
  ('Bhosari', 'Sant Tukaram Nagar', 6272, 413),
  ('Bibwewadi', 'Swargate', 4023, 403),
  ('Bopodi', 'Bopodi', 1142, 129),
  ('Camp', 'Pune Railway Station', 2265, 171),
  ('Charholi Budruk', 'Kalyani Nagar', 10973, 958),
  ('Chinchwad', 'PCMC', 2403, 192),
  ('Deccan Gymkhana', 'Deccan Gymkhana', 712, 75),
  ('Dhanori', 'Yerwada', 4866, 346),
  ('Dhayari', 'Nal Stop', 8818, 641),
  ('Erandwane', 'Nal Stop', 736, 67),
  ('Gultekadi', 'Swargate', 2455, 198),
  ('Guruwar Peth', 'Swargate', 915, 90),
  ('Hadapsar', 'Pune Railway Station', 8289, 612),
  ('Hinjewadi', 'PCMC', 11123, 790),
  ('Kalyani Nagar', 'Kalyani Nagar', 1547, 156),
  ('Karve Nagar', 'Anand Nagar', 2772, 293),
  ('Katraj', 'Swargate', 6636, 624),
  ('Keshav Nagar', 'Ramwadi', 8443, 563),
  ('Kharadi', 'Ramwadi', 6546, 365),
  ('Kondhwa', 'Swargate', 6924, 485),
  ('Koregaon Park', 'Bund Garden', 2625, 270),
  ('Kothrud', 'Vanaz', 426, 51),
  ('Lohegaon', 'Kalyani Nagar', 7591, 531),
  ('Magarpatta', 'Ramwadi', 9699, 637),
  ('Mahalunge', 'Range Hill', 10978, 710),
  ('Model Colony', 'Range Hill', 1889, 188),
  ('Mundhwa', 'Yerwada', 7119, 624),
  ('Narayan Peth', 'Chhatrapati Sambhaji Udyan', 678, 103),
  ('Narhe', 'Nal Stop', 9974, 772),
  ('NIBM', 'Swargate', 7887, 591),
  ('Parvati', 'Swargate', 3051, 335),
  ('Pashan', 'Range Hill', 6037, 484),
  ('Pimple Saudagar', 'Kasarwadi', 3671, 329),
  ('Pimpri', 'PCMC', 0, 0),
  ('Pimpri-Chinchwad', 'PCMC', 860, 139),
  ('Punawale', 'PCMC', 9400, 666),
  ('Rasta Peth', 'Kasba Peth', 1243, 133),
  ('Ravet', 'PCMC', 8531, 606),
  ('Sadashiv Peth', 'Deccan Gymkhana', 1641, 152),
  ('Shaniwar Peth', 'Chhatrapati Sambhaji Udyan', 433, 59),
  ('Shivajinagar', 'District Court (Civil Court)', 1513, 126),
  ('Shukrawar Peth', 'Mandai', 357, 67),
  ('Sinhagad Road', 'Nal Stop', 4760, 391),
  ('Someshwarwadi', 'Range Hill', 4169, 348),
  ('Swargate', 'Swargate', 2, 0),
  ('Tathawade', 'PCMC', 10047, 618),
  ('Undri', 'Swargate', 9768, 714),
  ('Viman Nagar', 'Ramwadi', 1046, 124),
  ('Vishrantwadi', 'Yerwada', 4259, 319),
  ('Wadgaon Sheri', 'Ramwadi', 3653, 270),
  ('Wagholi', 'Ramwadi', 9218, 431),
  ('Wakad', 'PCMC', 8313, 581),
  ('Wanowrie', 'Pune Railway Station', 7360, 533),
  ('Warje', 'Anand Nagar', 4767, 392),
  ('Yerwada', 'Yerwada', 697, 48)
) as v(locality_name, station_name, road_distance_m, road_seconds)
join private.cities c on c.slug = 'pune'
join private.localities l on l.city_id = c.id and l.name = v.locality_name
join private.metro_stations m on m.city_id = c.id and m.name = v.station_name
on conflict (locality_id) do update set
  station_id = excluded.station_id,
  road_distance_m = excluded.road_distance_m,
  road_seconds = excluded.road_seconds,
  source = excluded.source;

create or replace function public.commute_context(p_refs jsonb,p_destination jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    'baseline', case when cache.car_seconds is not null or cache.motorbike_seconds is not null then
      jsonb_build_object('car_seconds',cache.car_seconds,'motorbike_seconds',cache.motorbike_seconds,
        'distance_m',cache.distance_m,'precision','locality','direction','home_to_office') end,
    'straight_line_m', case when destination_point is not null and cache.car_seconds is null and cache.motorbike_seconds is null then
      round(extensions.st_distance(e.point::extensions.geography,destination_point::extensions.geography))::integer end,
    'distance_kind', case when destination_point is not null and cache.car_seconds is null and cache.motorbike_seconds is null then 'straight_line' end,
    'peak_available',false,
    'is_demo',e.is_demo,
    'pois',coalesce(nearby.items,'[]'::jsonb),
    'nearest_metro', case
      when road_metro.name is not null then
        jsonb_build_object('name', road_metro.name, 'line', road_metro.line,
          'distance_m', road_metro.road_distance_m, 'distance_kind', 'road')
      when fallback_metro.name is not null then
        jsonb_build_object('name', fallback_metro.name, 'line', fallback_metro.line,
          'distance_m', fallback_metro.distance_m, 'distance_kind', 'straight_line')
      else null end
  )),'{}'::jsonb) into result
  from (select distinct r->>'kind' as kind, (r->>'id')::uuid id from jsonb_array_elements(p_refs) r) requested
  join private.catalog_entries e on e.kind = requested.kind and e.id = requested.id
  join private.cities c on c.slug = 'pune' and c.public_enabled
  join private.localities l on l.city_id = c.id and l.name = e.locality
  left join private.commute_versions version on version.is_demo = e.is_demo and version.active
  left join lateral (
    select max(route.seconds) filter(where route.mode='car') car_seconds,
      max(route.seconds) filter(where route.mode='motorbike') motorbike_seconds,
      coalesce(
        max(route.distance_m) filter(where route.mode='car'),
        max(route.distance_m) filter(where route.mode='motorbike')
      ) distance_m
    from private.commute_estimates route
    where route.version_id=version.id and route.locality_id=l.id and route.hub_id=office_id
      and route.direction='home_to_office'
  ) cache on true
  left join lateral (
    select jsonb_agg(jsonb_build_object('category', a.category, 'name', p.name, 'distance_m', a.distance_m,
      'distance_kind', 'straight_line') order by a.category) as items
    from private.listing_pois a join private.pois p on p.id = a.poi_id
    where a.kind=e.kind and a.catalog_id=e.id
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

  return jsonb_build_object('hubs',hub_rows,'entries',result);
end
$$;
