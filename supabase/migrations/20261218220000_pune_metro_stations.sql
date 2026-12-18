create table private.metro_stations (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references private.cities(id) on delete cascade,
  slug text not null unique,
  name text not null,
  line text not null check (line in ('Purple Line', 'Aqua Line', 'Purple & Aqua Line')),
  point extensions.geometry(Point, 4326) not null,
  is_operational boolean not null default true
);

create index metro_stations_geography_idx on private.metro_stations using gist ((point::extensions.geography));

revoke all on private.metro_stations from public, anon, authenticated;
alter table private.metro_stations enable row level security;
grant select on private.metro_stations to gjh_geo_reader;
create policy geo_reader on private.metro_stations for select to gjh_geo_reader using (true);

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, s.slug, s.name, s.line,
  extensions.st_setsrid(extensions.st_makepoint(s.lng, s.lat), 4326), true
from private.cities c cross join (values
  ('pcmc', 'PCMC', 'Purple Line', 73.8037, 18.6279),
  ('sant-tukaram-nagar', 'Sant Tukaram Nagar', 'Purple Line', 73.8168, 18.6200),
  ('bhosari', 'Bhosari (Nashik Phata)', 'Purple Line', 73.8225, 18.6095),
  ('kasarwadi', 'Kasarwadi', 'Purple Line', 73.8258, 18.5988),
  ('phugewadi', 'Phugewadi', 'Purple Line', 73.8295, 18.5877),
  ('dapodi', 'Dapodi', 'Purple Line', 73.8327, 18.5754),
  ('bopodi', 'Bopodi', 'Purple Line', 73.8364, 18.5624),
  ('khadki', 'Khadki', 'Purple Line', 73.8406, 18.5529),
  ('range-hill', 'Range Hill', 'Purple Line', 73.8371, 18.5403),
  ('shivajinagar', 'Shivajinagar', 'Purple Line', 73.8498, 18.5324),
  ('district-court', 'District Court (Civil Court)', 'Purple & Aqua Line', 73.8548, 18.5262),
  ('kasba-peth', 'Kasba Peth', 'Purple Line', 73.8576, 18.5194),
  ('mandai', 'Mandai', 'Purple Line', 73.8555, 18.5135),
  ('swargate', 'Swargate', 'Purple Line', 73.8587, 18.5018),
  ('vanaz', 'Vanaz', 'Aqua Line', 73.8049, 18.5084),
  ('anand-nagar', 'Anand Nagar', 'Aqua Line', 73.8161, 18.5082),
  ('ideal-colony', 'Ideal Colony', 'Aqua Line', 73.8229, 18.5094),
  ('nal-stop', 'Nal Stop', 'Aqua Line', 73.8318, 18.5105),
  ('garware-college', 'Garware College', 'Aqua Line', 73.8390, 18.5117),
  ('deccan-gymkhana', 'Deccan Gymkhana', 'Aqua Line', 73.8442, 18.5162),
  ('chhatrapati-sambhaji-udyan', 'Chhatrapati Sambhaji Udyan', 'Aqua Line', 73.8484, 18.5204),
  ('pmc', 'PMC', 'Aqua Line', 73.8527, 18.5236),
  ('mangalwar-peth', 'Mangalwar Peth', 'Aqua Line', 73.8655, 18.5284),
  ('pune-railway-station', 'Pune Railway Station', 'Aqua Line', 73.8744, 18.5289),
  ('ruby-hall-clinic', 'Ruby Hall Clinic', 'Aqua Line', 73.8777, 18.5335),
  ('bund-garden', 'Bund Garden', 'Aqua Line', 73.8825, 18.5396),
  ('yerwada', 'Yerwada', 'Aqua Line', 73.8891, 18.5471),
  ('kalyani-nagar', 'Kalyani Nagar', 'Aqua Line', 73.9025, 18.5535),
  ('ramwadi', 'Ramwadi', 'Aqua Line', 73.9144, 18.5597)
) as s(slug, name, line, lng, lat)
where c.slug = 'pune'
on conflict (slug) do update set
  name = excluded.name,
  line = excluded.line,
  point = excluded.point,
  is_operational = excluded.is_operational;

-- Replacing the function preserves its existing owner and execute grants.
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
        'precision','locality','direction','home_to_office') end,
    'straight_line_m', case when destination_point is not null and cache.car_seconds is null and cache.motorbike_seconds is null then
      round(extensions.st_distance(e.point::extensions.geography,destination_point::extensions.geography))::integer end,
    'distance_kind', case when destination_point is not null and cache.car_seconds is null and cache.motorbike_seconds is null then 'straight_line' end,
    'peak_available',false,
    'is_demo',e.is_demo,
    'pois',coalesce(nearby.items,'[]'::jsonb),
    'nearest_metro', case when metro.name is not null then
      jsonb_build_object('name', metro.name, 'line', metro.line,
        'distance_m', metro.distance_m, 'distance_kind', 'straight_line')
      else null end
  )),'{}'::jsonb) into result
  from (select distinct r->>'kind' as kind, (r->>'id')::uuid id from jsonb_array_elements(p_refs) r) requested
  join private.catalog_entries e on e.kind = requested.kind and e.id = requested.id
  join private.cities c on c.slug = 'pune' and c.public_enabled
  join private.localities l on l.city_id = c.id and l.name = e.locality
  left join private.commute_versions version on version.is_demo = e.is_demo and version.active
  left join lateral (
    select max(route.seconds) filter(where route.mode='car') car_seconds,
      max(route.seconds) filter(where route.mode='motorbike') motorbike_seconds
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
    select m.name, m.line,
      round(extensions.st_distance(e.point::extensions.geography, m.point::extensions.geography))::integer as distance_m
    from private.metro_stations m
    where m.city_id = c.id and m.is_operational
    order by extensions.st_distance(e.point::extensions.geography, m.point::extensions.geography), m.name
    limit 1
  ) metro on true;

  return jsonb_build_object('hubs',hub_rows,'entries',result);
end
$$;
