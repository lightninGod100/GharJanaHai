-- Keep attached listings consistent when an OSM property moves to a closer locality.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'private.listings'::regclass
      and conname = 'listings_property_id_category_locality_id_fkey'
      and confupdtype <> 'c'
  ) then
    alter table private.listings
      drop constraint listings_property_id_category_locality_id_fkey,
      add constraint listings_property_id_category_locality_id_fkey
        foreign key (property_id, category, locality_id)
        references private.properties (id, category, locality_id) on update cascade;
  end if;
end
$$;

drop function if exists private.import_pg_places(jsonb, boolean);

create or replace function private.import_pg_places(
  p_rows jsonb, p_demo boolean default false, p_city text default 'pune'
)
returns integer language plpgsql set search_path = '' as $$
declare
  v_city_id uuid;
  city_name text;
  city_bounds extensions.geometry;
  fallback_id uuid;
  result integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or p_demo is null then
    raise exception using errcode = '22023', message = 'Invalid OSM property import';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception using errcode = '22023', message = 'Invalid OSM property batch size';
  end if;

  select c.id, c.name, c.bounds into v_city_id, city_name, city_bounds
  from private.cities c
  where c.slug = p_city and c.public_enabled;
  if city_bounds is null then
    raise exception using errcode = '22023', message = 'No approved OSM property import area for this city';
  end if;

  if not exists (
    select 1 from private.localities l
    where l.city_id = v_city_id and l.representative_point is not null
  ) then
    insert into private.localities (city_id, name)
    values (v_city_id, city_name)
    on conflict (city_id, name) do nothing;

    select l.id into fallback_id from private.localities l
    where l.city_id = v_city_id and l.name = city_name;
  end if;

  insert into private.properties (id, locality_id, title, point, precision, category, is_public, is_demo, source_key)
  select md5(k.source_key)::uuid, coalesce(nearby.id, fallback_id), btrim(p.name),
    location.point, 'approx_area', 'pg', true, p_demo, k.source_key
  from jsonb_to_recordset(p_rows) as p(type text, id bigint, name text, lng double precision, lat double precision)
  cross join lateral (values ('osm:' || p.type || ':' || p.id)) k(source_key)
  cross join lateral (values (extensions.st_setsrid(extensions.st_makepoint(p.lng, p.lat), 4326))) location(point)
  left join lateral (
    -- The closest locality within 3 km is also the closest overall. Use the
    -- same ordering for points farther out so they still get a locality.
    select l.id from private.localities l
    where l.city_id = v_city_id and l.representative_point is not null
    order by extensions.st_distance(l.representative_point::extensions.geography, location.point::extensions.geography), l.id
    limit 1
  ) nearby on true
  where p.type in ('node', 'way', 'relation') and p.id > 0 and length(btrim(p.name)) between 1 and 180
    and p.lng between -180 and 180 and p.lat between -90 and 90
    and extensions.st_covers(city_bounds, location.point)
  on conflict (source_key) do update set title = excluded.title, point = excluded.point, locality_id = excluded.locality_id
    where private.properties.is_demo = excluded.is_demo;
  get diagnostics result = row_count;
  if result <> jsonb_array_length(p_rows) then
    raise exception using errcode = '22023', message = 'OSM property keys, scope or coordinates are invalid';
  end if;
  return result;
end
$$;

alter function private.import_pg_places(jsonb, boolean, text) owner to postgres;
revoke all on function private.import_pg_places(jsonb, boolean, text) from public, anon, authenticated, service_role;

create or replace function public.curation_pg_places(p_locality uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'locality_id', p.locality_id,
    'point', jsonb_build_array(extensions.st_x(p.point), extensions.st_y(p.point))) order by p.title), '[]')
  from (
    select p.id, p.title, p.locality_id, p.point from private.properties p
    join private.localities l on l.id = p.locality_id join private.cities c on c.id = l.city_id
    where private.is_curator(private.hunt_actor()) and p.locality_id = p_locality
      and c.public_enabled and p.category = 'pg' and p.is_public
    order by p.title, p.id limit 150
  ) p
$$;

alter function public.curation_pg_places(uuid) owner to postgres;
revoke all on function public.curation_pg_places(uuid) from public, anon, authenticated, service_role;
grant execute on function public.curation_pg_places(uuid) to authenticated;
