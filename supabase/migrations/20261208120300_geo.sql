create table private.hubs (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references private.cities on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  point extensions.geometry(Point, 4326) not null,
  sort_order integer not null
);

insert into private.cities (id, slug, name, public_enabled)
values ('40000000-0000-4000-8000-000000000001', 'pune', 'Pune', true)
on conflict (slug) do nothing;

-- Representative office-area pins. Provider routing snaps them to the road network.
insert into private.hubs (city_id, slug, name, point, sort_order)
select city.id, h.slug, h.name, extensions.st_setsrid(extensions.st_makepoint(h.lng, h.lat), 4326), h.ordinal
from private.cities city
cross join (values
  ('hinjewadi-phase-1','Hinjewadi Phase 1',73.7342,18.5938,1),
  ('hinjewadi-phase-2','Hinjewadi Phase 2',73.7108,18.5983,2),
  ('hinjewadi-phase-3','Hinjewadi Phase 3',73.6858,18.5856,3),
  ('eon-it-park','EON IT Park',73.9503327,18.5540596,4),
  ('wtc-kharadi','WTC Kharadi',73.9497426,18.5526951,5),
  ('magarpatta-cybercity','Magarpatta Cybercity',73.9260,18.5154,6),
  ('commerzone','Commerzone',73.8839347,18.5616343,7),
  ('baner-balewadi','Baner / Balewadi',73.7761,18.5692,8),
  ('sp-infocity','SP Infocity',73.9537011,18.4908085,9)
) as h(slug,name,lng,lat,ordinal)
where city.slug = 'pune'
on conflict (slug) do nothing;

insert into private.localities (id, city_id, name, representative_point)
select l.id::uuid, c.id, l.name, extensions.st_setsrid(extensions.st_makepoint(l.lng,l.lat),4326)
from private.cities c
cross join (values
  ('30000000-0000-4000-8000-000000000001','Kharadi',73.949,18.552),
  ('30000000-0000-4000-8000-000000000002','Wakad',73.767,18.600),
  ('30000000-0000-4000-8000-000000000003','Baner',73.782,18.557),
  ('30000000-0000-4000-8000-000000000004','Hinjewadi',73.7342,18.5938)
) l(id,name,lng,lat)
where c.slug='pune'
on conflict (city_id,name) do update
set representative_point=coalesce(private.localities.representative_point,excluded.representative_point);

update private.localities as l set aliases = array_append(l.aliases, a.alias)
from private.cities c, (values ('Kharadi','Kharadi Gaon'),('Wakad','Wakad Gaon'),('Baner','Baner Gaon')) a(name,alias)
where c.id = l.city_id and c.slug = 'pune' and l.name = a.name and not a.alias = any(l.aliases);

create table private.commute_versions (
  id uuid primary key,
  is_demo boolean not null,
  provider text not null check (length(provider) between 1 and 64),
  payload_hash text not null,
  fetched_at timestamptz not null default now(),
  active boolean not null default false
);
create unique index commute_one_active_per_scope on private.commute_versions(is_demo) where active;
create table private.commute_estimates (
  version_id uuid not null references private.commute_versions on delete cascade,
  locality_id uuid not null references private.localities on delete cascade,
  hub_id uuid not null references private.hubs on delete cascade,
  direction text not null check (direction in ('home_to_office','office_to_home')),
  mode text not null check (mode in ('car','motorbike')),
  seconds integer check (seconds >= 0),
  distance_m integer check (distance_m >= 0),
  peak_evidence jsonb,
  check ((seconds is null) = (distance_m is null)),
  primary key (version_id, locality_id, hub_id, direction, mode)
);

create table private.pois (
  id uuid primary key default gen_random_uuid(),
  osm_type text not null check (osm_type in ('node','way','relation')),
  osm_id bigint not null check (osm_id > 0),
  category text not null check (category in ('market','pharmacy','nightlife','cafe','fitness','transit')),
  name text not null check (length(btrim(name)) between 1 and 180),
  point extensions.geometry(Point, 4326) not null,
  is_demo boolean not null,
  unique (osm_type, osm_id, is_demo)
);
create index pois_geography_idx on private.pois using gist ((point::extensions.geography));
create table private.listing_pois (
  kind text not null check (kind in ('vacancy','place')),
  catalog_id uuid not null,
  category text not null,
  poi_id uuid not null references private.pois on delete cascade,
  distance_m integer not null check (distance_m between 0 and 2000),
  primary key (kind, catalog_id, category)
);

-- Validate the full set prior to the activation flip. Writers are serialized; reads see one committed version.
create function private.publish_commutes(p_version uuid, p_demo boolean, p_provider text, p_rows jsonb)
returns uuid language plpgsql volatile set search_path = '' as $$
declare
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

  perform pg_advisory_xact_lock(157298, case when p_demo then 1 else 2 end);
  fingerprint := md5(p_rows::text);
  select * into old_version from private.commute_versions where id = p_version;
  if found then
    if old_version.payload_hash = fingerprint and old_version.is_demo = p_demo
      and old_version.provider = p_provider then return p_version; end if;
    raise exception using errcode = '22023', message = 'Version already contains different route data';
  end if;

  insert into private.commute_versions(id, is_demo, provider, payload_hash)
  values (p_version, p_demo, p_provider, fingerprint);

  insert into private.commute_estimates(version_id, locality_id, hub_id, direction, mode, seconds, distance_m, peak_evidence)
  select p_version, i.locality_id, i.hub_id, i.direction, i.mode, i.seconds, i.distance_m, i.peak_evidence
  from jsonb_to_recordset(p_rows) as i(locality_id uuid, hub_id uuid, direction text, mode text,
    seconds integer, distance_m integer, peak_evidence jsonb);

  if exists (
    select 1 from private.commute_estimates e
    join private.localities l on l.id = e.locality_id
    join private.hubs h on h.id = e.hub_id
    join private.cities c on c.id = l.city_id
    where e.version_id = p_version and
      (c.slug <> 'pune' or not c.public_enabled or h.city_id <> c.id or l.representative_point is null)
  ) or exists (
    select 1 from private.localities l
    join private.cities c on c.id = l.city_id
    join private.hubs h on h.city_id = c.id
    cross join (values ('car'),('motorbike')) m(mode)
    where c.slug = 'pune' and c.public_enabled and l.representative_point is not null and not exists (
      select 1 from private.commute_estimates e where e.version_id = p_version and e.locality_id = l.id
        and e.hub_id = h.id and e.mode = m.mode and e.direction = 'home_to_office'
    )
  ) then raise exception using errcode = '22023', message = 'Matrix must cover all configured Pune routes and modes'; end if;

  update private.commute_versions set active = false where active and is_demo = p_demo;
  update private.commute_versions set active = true where id = p_version;
  return p_version;
exception when unique_violation or check_violation or not_null_violation or foreign_key_violation then
  raise exception using errcode = '22023', message = 'Invalid, duplicate, or unknown matrix route';
end
$$;

create function private.refresh_entry_pois(p_kind text,p_id uuid,p_city uuid,p_point extensions.geometry,p_demo boolean)
returns void language plpgsql set search_path = '' as $$
begin
  delete from private.listing_pois where kind = p_kind and catalog_id = p_id;
  if not exists (select 1 from private.cities where id = p_city and slug = 'pune') then return; end if;
  insert into private.listing_pois(kind,catalog_id,category,poi_id,distance_m)
  select distinct on (p.category) p_kind, p_id, p.category, p.id,
    round(extensions.st_distance(p.point::extensions.geography,p_point::extensions.geography))::integer
  from private.pois p
  where p.is_demo = p_demo and extensions.st_dwithin(p.point::extensions.geography,p_point::extensions.geography,2000)
  order by p.category, extensions.st_distance(p.point::extensions.geography,p_point::extensions.geography), p.id;
end
$$;

create function private.track_entry_pois()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  entry_kind text := case tg_table_name when 'listings' then 'vacancy' else 'place' end;
begin
  if tg_op = 'DELETE' then
    delete from private.listing_pois where kind = entry_kind and catalog_id = old.id;
    return old;
  end if;
  perform private.refresh_entry_pois(entry_kind,new.id,
    (select l.city_id from private.localities l where l.id = new.locality_id),new.point,new.is_demo);
  return new;
end
$$;

create trigger listing_nearby_context after insert or update of point, locality_id, is_demo or delete on private.listings
for each row execute function private.track_entry_pois();
create trigger place_nearby_context after insert or update of point, locality_id, is_demo or delete on private.properties
for each row execute function private.track_entry_pois();

create function private.import_pois(p_rows jsonb,p_demo boolean default false)
returns integer language plpgsql set search_path = '' as $$
declare
  count_rows integer;
  entry record;
begin
  if p_demo is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid amenity extract';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 10000 then
    raise exception using errcode = '22023', message = 'Invalid amenity extract size';
  end if;
  lock table private.listings, private.properties in share row exclusive mode;

  insert into private.pois(osm_type,osm_id,category,name,point,is_demo)
  select p.type,p.id,p.category,p.name,extensions.st_setsrid(extensions.st_makepoint(p.lng,p.lat),4326),p_demo
  from jsonb_to_recordset(p_rows) as p(type text,id bigint,category text,name text,lng double precision,lat double precision)
  where p.lng between 73.59 and 74.16 and p.lat between 18.35 and 18.76
  on conflict (osm_type,osm_id,is_demo) do update set category = excluded.category, name = excluded.name, point = excluded.point;
  get diagnostics count_rows = row_count;
  if count_rows <> jsonb_array_length(p_rows) then
    raise exception using errcode = '22023', message = 'Amenity point is outside the approved Pune extract area';
  end if;

  for entry in
    select 'vacancy' as kind, v.id, v.point, l.city_id from private.listings v
      join private.localities l on l.id = v.locality_id where v.is_demo = p_demo
    union all
    select 'place', v.id, v.point, l.city_id from private.properties v
      join private.localities l on l.id = v.locality_id where v.is_demo = p_demo
  loop perform private.refresh_entry_pois(entry.kind,entry.id,entry.city_id,entry.point,p_demo); end loop;
  return count_rows;
end
$$;

create role gjh_geo_reader nologin;
grant gjh_geo_reader to postgres;
grant usage on schema private, extensions to gjh_geo_reader;
grant create on schema public to gjh_geo_reader;
grant select on private.catalog_entries, private.cities, private.localities, private.hubs,
  private.commute_versions, private.commute_estimates, private.listing_pois, private.pois to gjh_geo_reader;
create policy geo_read_cities on private.cities for select to gjh_geo_reader using (slug = 'pune' and public_enabled);
create policy geo_read_localities on private.localities for select to gjh_geo_reader using (true);

do $$
declare relation text;
begin
  foreach relation in array array['hubs','commute_versions','commute_estimates','pois','listing_pois'] loop
    execute format('revoke all on private.%I from public, anon, authenticated', relation);
    execute format('alter table private.%I enable row level security', relation);
    execute format('create policy geo_reader on private.%I for select to gjh_geo_reader using (true)', relation);
  end loop;
end
$$;

create function public.commute_context(p_refs jsonb,p_destination jsonb)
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
      select h.id into office_id from private.hubs h join private.cities c on c.id = h.city_id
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
    'straight_line_m', case when destination_point is not null then
      round(extensions.st_distance(e.point::extensions.geography,destination_point::extensions.geography))::integer end,
    'distance_kind', case when destination_point is not null then 'straight_line' end,
    'peak_available',false,
    'is_demo',e.is_demo,
    'pois',coalesce(nearby.items,'[]'::jsonb)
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
  ) nearby on true;

  return jsonb_build_object('hubs',hub_rows,'entries',result);
end
$$;

alter function public.commute_context(jsonb,jsonb) owner to gjh_geo_reader;
grant execute on function private.hunt_point(jsonb) to gjh_geo_reader;
revoke create on schema public from gjh_geo_reader;
revoke all on function private.publish_commutes(uuid,boolean,text,jsonb), private.import_pois(jsonb,boolean),
  private.refresh_entry_pois(text,uuid,uuid,extensions.geometry,boolean), private.track_entry_pois()
  from public, anon, authenticated, service_role;
revoke all on function public.commute_context(jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.commute_context(jsonb,jsonb) to anon,authenticated;
