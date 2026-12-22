update private.cities set public_enabled = true where slug = 'bengaluru';

alter policy geo_read_cities on private.cities using (public_enabled);
alter policy geo_read_localities on private.localities using (
  exists (select 1 from private.cities c where c.id = city_id and c.public_enabled)
);
alter policy geo_reader on private.hubs using (
  exists (select 1 from private.cities c where c.id = city_id and c.public_enabled)
);
alter policy geo_reader on private.metro_stations using (
  exists (select 1 from private.cities c where c.id = city_id and c.public_enabled)
);
alter policy ingest_read_pune on private.cities rename to ingest_read_live_cities;
alter policy ingest_read_live_cities on private.cities using (public_enabled);

-- Replace the catalog views in place to preserve their column contracts and ownership.
create or replace view private.visible_vacancies as
 select l.id,
    l.property_id,
    l.locality_id,
    l.owner_id,
    l.title,
    l.category,
    l.source_kind,
    l.point,
    l."precision",
    l.rent_basis,
    l.bhk,
    l.pg_sharing,
    l.gender,
    l.furnishing,
    l.available_on,
    l.diet,
    l.no_smoking,
    l.no_alcohol,
    l.attached_washroom,
    l.vibe,
    l.is_broker,
    l.is_demo,
    l.state,
    l.posted_at,
    l.bumped_at,
    l.last_confirmed_at,
    l.first_seen_at,
    l.expires_at,
    locality.name as locality,
    coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
    path.kind as contact_kind,
    path.source_url,
    path.source_access,
        case rent.state
            when 'zero'::private.charge_state then 0
            when 'amount'::private.charge_state then rent.amount_inr
            else null::integer
        end as rent_inr
   from private.listings l
     join private.localities locality on locality.id = l.locality_id
     join private.cities city on city.id = locality.city_id
     join lateral ( select cp.kind,
            cp.source_url,
            cp.source_access
           from private.contact_paths cp
             left join private.contact_methods cm on cm.id = cp.contact_method_id
          where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null and (cp.kind <> 'tenant_request'::private.contact_kind or cm.owner_id = l.owner_id and cm.revoked_at is null) and (cp.kind <> 'poster_permission'::private.contact_kind or l.is_demo or private.permission_path_verified(cp.id))
          order by (cp.kind = 'tenant_request'::private.contact_kind) desc, cp.verified_at desc, cp.id
         limit 1) path on true
     left join private.listing_charges rent on rent.listing_id = l.id and rent.type = 'rent'::private.charge_type
  where city.public_enabled
    and l.state = 'published'::text
    and l.expires_at > now()
    and ((not l.is_test and not l.is_demo) or public.is_dev_user());

create or replace view private.catalog_entries as
select 'vacancy'::text as kind, v.id, v.title, v.category, v.point, v.precision, v.locality,
  v.rent_inr, v.rent_basis, v.is_demo, v.is_broker, v.bhk, v.pg_sharing, v.gender,
  v.furnishing, v.available_on, v.diet, v.no_smoking, v.no_alcohol,
  v.attached_washroom, v.vibe, v.sort_at, v.contact_kind, v.source_url, v.source_access,
  v.posted_at, v.bumped_at, v.last_confirmed_at, v.locality_id
from private.visible_vacancies as v
union all
select 'place', p.id, p.title, p.category, p.point, p.precision, locality.name,
  null, null, p.is_demo, null, null, null, null, null, null, null, null, null, null, null,
  p.first_seen_at, null, null, null, null, null, null, p.locality_id
from private.properties as p
join private.localities as locality on locality.id = p.locality_id
join private.cities as city on city.id = locality.city_id
where city.public_enabled and p.category = 'pg' and p.is_public
  and (not p.is_demo or public.is_dev_user())
  and not exists (select 1 from private.visible_vacancies as v where v.property_id = p.id);

create or replace function private.catalog_commute_context(
  p_refs jsonb, p_destination jsonb, p_include_pois boolean, p_all_hubs boolean
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  office_id uuid;
  office_city_id uuid;
  requested_city text;
  hub_city_id uuid;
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
    if destination_kind = 'hub' and (p_destination - array['kind','slug','city']) = '{}'::jsonb then
      select h.id,h.point,h.city_id into office_id,destination_point,office_city_id from private.hubs h join private.cities c on c.id = h.city_id
      where c.public_enabled and h.slug = p_destination->>'slug'
        and (not (p_destination ? 'city') or c.slug = p_destination->>'city');
      if office_id is null then raise exception using errcode = '22023', message = 'Unknown office hub'; end if;
    elsif destination_kind = 'custom' and (p_destination - array['kind','point']) = '{}'::jsonb then
      destination_point := private.hunt_point(p_destination->'point');
      if destination_point is null then raise exception using errcode = '22023', message = 'Place a custom office pin'; end if;
    elsif destination_kind = 'city' and (p_destination - array['kind','slug']) = '{}'::jsonb then
      requested_city := p_destination->>'slug';
      if requested_city is null then
        raise exception using errcode = '22023', message = 'Invalid city';
      end if;
    else raise exception using errcode = '22023', message = 'Invalid destination'; end if;
  end if;

  select coalesce(office_city_id, (
    select c.id from private.cities c where c.slug = requested_city and c.public_enabled
  ), (
    select l.city_id
    from jsonb_array_elements(p_refs) with ordinality r(ref, position)
    join private.catalog_entries e on e.kind = r.ref->>'kind' and e.id = (r.ref->>'id')::uuid
    join private.localities l on l.id = e.locality_id
    order by r.position limit 1
  ), (
    select c.id from private.cities c where requested_city is null and c.slug = 'pune' and c.public_enabled
  )) into hub_city_id;

  select coalesce(jsonb_agg(jsonb_build_object('slug', h.slug, 'name', h.name, 'point',
    jsonb_build_array(extensions.st_x(h.point),extensions.st_y(h.point))) order by h.sort_order),'[]'::jsonb)
    into hub_rows
  from private.hubs h join private.cities c on c.id=h.city_id where h.city_id = hub_city_id and c.public_enabled;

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
  join private.localities l on l.id = e.locality_id
  join private.cities c on c.id = l.city_id and c.public_enabled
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
      select office_id, ''::text, case when office_city_id is null or office_city_id = c.id then destination_point end
      where not p_all_hubs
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
    where p_include_pois and a.kind=e.kind and a.catalog_id=e.id and p.city_id = c.id
  ) nearby on true
  left join lateral (
    select m.name, m.line, r.road_distance_m
    from private.locality_metro_routes r
    join private.metro_stations m on m.id = r.station_id and m.city_id = c.id and m.is_operational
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

create or replace function private.validate_share_preview(p_preview jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 p extensions.geometry;
 city_bounds extensions.geometry;
 bhk numeric;
 pg_sharing numeric;
 available_on text;
begin
 if jsonb_typeof(p_preview) is distinct from 'object' or length(p_preview::text)>30000
  or (p_preview-array['title','locality_id','category','rent_basis','point','precision','charges',
    'property_id','source_url','posted_on','broker_hint','society','bhk','pg_sharing','gender','furnishing',
    'available_on','diet','no_smoking','no_alcohol','attached_washroom','vibe'])<>'{}'::jsonb
  or length(coalesce(btrim(p_preview->>'title'),'')) not between 1 and 180
  or coalesce(p_preview->>'category','') not in ('room','flat','pg')
  or (p_preview->>'rent_basis' is not null and p_preview->>'rent_basis' not in ('room','flat','bed'))
  or coalesce(p_preview->>'precision','approx_area') not in ('approx_area','exact_society')
  or length(coalesce(p_preview->>'source_url',''))>512
  or length(coalesce(p_preview->>'society',''))>180
 then raise exception using errcode='22023',message='Invalid public field preview'; end if;
 bhk:=case when jsonb_typeof(p_preview->'bhk')='number' then (p_preview->>'bhk')::numeric end;
 pg_sharing:=case when jsonb_typeof(p_preview->'pg_sharing')='number' then (p_preview->>'pg_sharing')::numeric end;
 available_on:=p_preview->>'available_on';
 if (p_preview->>'bhk' is not null and (bhk is null or bhk<>trunc(bhk) or bhk not between 0 and 10))
  or (p_preview->>'pg_sharing' is not null and (pg_sharing is null or pg_sharing<>trunc(pg_sharing) or pg_sharing not between 1 and 10))
  or p_preview->>'gender' not in ('male','female','any')
  or p_preview->>'furnishing' not in ('unfurnished','semi_furnished','furnished')
  or p_preview->>'diet' not in ('veg_only','veg_preferred','no_restriction')
  or p_preview->>'vibe' not in ('peaceful','balanced','social')
  or (p_preview->>'no_smoking' is not null and jsonb_typeof(p_preview->'no_smoking')<>'boolean')
  or (p_preview->>'no_alcohol' is not null and jsonb_typeof(p_preview->'no_alcohol')<>'boolean')
  or (p_preview->>'attached_washroom' is not null and jsonb_typeof(p_preview->'attached_washroom')<>'boolean')
 then raise exception using errcode='22023',message='Invalid structured preview field'; end if;
 if available_on is not null then
   if jsonb_typeof(p_preview->'available_on')<>'string' or available_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   then raise exception using errcode='22023',message='Invalid availability date'; end if;
   begin
     perform available_on::date;
   exception when datetime_field_overflow or invalid_datetime_format then
     raise exception using errcode='22023',message='Invalid availability date';
   end;
 end if;
 select c.bounds into city_bounds from private.localities l join private.cities c on c.id=l.city_id
   where l.id=(p_preview->>'locality_id')::uuid and c.public_enabled;
 if not found then raise exception using errcode='22023',message='Choose a locality in a live city'; end if;
 p:=private.hunt_point(p_preview->'point');
 if extensions.st_covers(city_bounds, p) is not true
 then raise exception using errcode='22023',message='Confirm a point within the locality city bounds before requesting publication'; end if;
 if p_preview->>'property_id' is not null and (p_preview->>'category'<>'pg' or not exists(
   select 1 from private.properties where id=(p_preview->>'property_id')::uuid and is_public and category='pg'
   and locality_id=(p_preview->>'locality_id')::uuid
 )) then raise exception using errcode='22023',message='PG place does not match the reviewed vacancy'; end if;
 perform private.hunt_charges(coalesce(p_preview->'charges','[]'));
 return p_preview;
end
$$;

create or replace function public.ingest_claim_sources(p_force boolean default false, p_handles text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed jsonb;
  lease_start timestamptz := clock_timestamp();
begin
  with expired as (
    update private.ingest_runs
      set status = 'failed', finished_at = lease_start, lease_until = null, error = 'Run lease expired'
      where status = 'running' and lease_until <= lease_start
      returning source_id
  )
  update private.ingest_sources s
    set consecutive_failures = s.consecutive_failures + 1,
      paused_reason = coalesce(s.paused_reason,
        case when s.consecutive_failures >= 4 then 'Five consecutive run failures' end)
    from expired where s.id = expired.source_id;

  with due as (
    select s.id
    from private.ingest_sources s
    where exists (select 1 from private.cities c where c.id = s.city_id and c.public_enabled)
      and s.enabled and s.paused_reason is null and s.cadence_minutes > 0
      and (p_handles is null or s.handle = any(p_handles))
      and (p_handles is not null or s.config->>'archive_only' is distinct from 'true')
      and (p_force is true or s.last_run_at is null
        or s.last_run_at + make_interval(mins => s.cadence_minutes) <= lease_start)
      and not exists (select 1 from private.ingest_runs r where r.source_id = s.id and r.status = 'running')
    order by s.last_run_at nulls first, s.id
    for update of s skip locked
  ), runs as (
    insert into private.ingest_runs (source_id, started_at, lease_until)
    select id, lease_start, lease_start + interval '5 minutes' from due
    on conflict (source_id) where status = 'running' do nothing
    returning id, source_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'run_id', r.id, 'source_id', s.id, 'kind', s.kind, 'handle', s.handle,
    'label', s.label, 'city', c.slug, 'config', s.config, 'cursor', s.cursor, 'cadence_minutes', s.cadence_minutes
  ) order by s.handle), '[]'::jsonb)
  into claimed from runs r join private.ingest_sources s on s.id = r.source_id
  join private.cities c on c.id = s.city_id;
  return claimed;
end
$$;

drop function public.ingest_localities();
drop function public.ingest_lookup_society(uuid, text);
drop function public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean);

create function public.ingest_localities(p_city text default 'pune')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'name', l.name, 'aliases', l.aliases,
    'lng', extensions.st_x(l.representative_point), 'lat', extensions.st_y(l.representative_point)
  ) order by l.name), '[]'::jsonb)
  from private.localities l join private.cities c on c.id = l.city_id
  where c.slug = p_city and c.public_enabled and l.representative_point is not null
$$;

create function public.ingest_lookup_society(p_locality_id uuid, p_norm_name text, p_city text default 'pune')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'hit', true, 'id', s.id, 'name', s.name, 'miss', s.miss, 'confidence', s.confidence,
      'lng', extensions.st_x(s.point), 'lat', extensions.st_y(s.point)
    )
    from private.geocoded_societies s join private.cities c on c.id = s.city_id
    where c.slug = p_city and c.public_enabled
      and (p_locality_id is null or exists (
        select 1 from private.localities l where l.id = p_locality_id and l.city_id = c.id
      ))
      and (
      (s.locality_id = p_locality_id and (s.norm_name = p_norm_name
        or (not s.miss and extensions.similarity(s.norm_name, p_norm_name) >= 0.72)))
      or (s.locality_id is null and s.norm_name = p_norm_name)
    )
    order by case when s.norm_name = p_norm_name and s.locality_id = p_locality_id then 0
      when s.norm_name = p_norm_name then 1 else 2 end,
      extensions.similarity(s.norm_name, p_norm_name) desc, s.checked_at desc, s.id
    limit 1
  ), jsonb_build_object('hit', false, 'id', null, 'name', null, 'miss', null, 'confidence', null, 'lng', null, 'lat', null))
$$;

create function public.ingest_cache_society(
  p_locality_id uuid, p_name text, p_norm_name text, p_lng double precision, p_lat double precision,
  p_provider text, p_confidence numeric, p_miss boolean, p_city text default 'pune'
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  selected_city_id uuid;
  city_bounds extensions.geometry;
  society_point extensions.geometry;
  society_id uuid;
begin
  select c.id, c.bounds into selected_city_id, city_bounds from private.cities c where c.slug = p_city and c.public_enabled;
  if not p_miss and p_lng between -180 and 180 and p_lat between -90 and 90 then
    society_point := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326);
  end if;
  if selected_city_id is null or p_miss is null or coalesce(length(btrim(p_norm_name)), 0) = 0 or coalesce(length(btrim(p_name)), 0) = 0
    or (p_locality_id is not null and not exists (
      select 1 from private.localities l where l.id = p_locality_id and l.city_id = selected_city_id
    )) or (not p_miss and (extensions.st_covers(city_bounds, society_point) is not true))
    or (p_confidence is not null and p_confidence not between 0 and 1)
  then raise exception using errcode = '22023', message = 'Invalid city society cache entry'; end if;

  insert into private.geocoded_societies (city_id, locality_id, name, norm_name, point, provider, confidence, miss)
  values (selected_city_id, p_locality_id, p_name, p_norm_name, society_point,
    p_provider, p_confidence, p_miss)
  on conflict (city_id, norm_name, locality_id) do update set
    name = excluded.name, point = excluded.point, provider = excluded.provider,
    confidence = excluded.confidence, miss = excluded.miss, checked_at = now()
  returning id into society_id;
  return society_id;
end
$$;

-- Keep the previous call shapes through defaults and restrict execution to the service role.
grant create on schema public to gjh_ingest_writer;
alter function public.ingest_localities(text) owner to gjh_ingest_writer;
alter function public.ingest_lookup_society(uuid, text, text) owner to gjh_ingest_writer;
alter function public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean, text)
  owner to gjh_ingest_writer;
revoke create on schema public from gjh_ingest_writer;
revoke all on function public.ingest_localities(text), public.ingest_lookup_society(uuid, text, text),
  public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ingest_localities(text), public.ingest_lookup_society(uuid, text, text),
  public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean, text)
  to service_role;

insert into private.ingest_sources (city_id, kind, handle, label, config, enabled, consent_note, cadence_minutes)
select id, 'portal_search', 'rentmeup_bengaluru', 'RentMeUp Bengaluru', '{"archive_only":true}', true,
  'Public listing on RentMeUp', 30
from private.cities where slug = 'bengaluru'
on conflict (kind, handle) do nothing;

-- Only the active promotion run can read candidates. The ingest item key makes repeat runs safe.
create function public.ingest_rentmeup_bengaluru_candidates(p_run_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.posted_at desc, candidate.external_id), '[]'::jsonb)
  from (
    select a.external_id, a.canonical_url, a.posted_at, a.json_ld
    from private.ingest_runs r
    join private.ingest_sources s on s.id = r.source_id
    join private.rentmeup_archive a on a.city = 'bengaluru' and a.source = 'rentmeup'
    where r.id = p_run_id and r.status = 'running' and r.lease_until > now()
      and s.handle = 'rentmeup_bengaluru' and s.kind = 'portal_search'
      and a.posted_at > now() - interval '28 days' and a.posted_at <= now()
      and not exists (select 1 from private.ingest_items i
        where i.source_id = s.id and i.external_id = a.external_id)
    order by a.posted_at desc, a.external_id
    limit 15
  ) candidate;
$$;
revoke all on function public.ingest_rentmeup_bengaluru_candidates(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ingest_rentmeup_bengaluru_candidates(uuid) to service_role;
