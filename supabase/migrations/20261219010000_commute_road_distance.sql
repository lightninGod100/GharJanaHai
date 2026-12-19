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
