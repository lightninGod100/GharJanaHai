create or replace function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  portal_pattern constant text := '(nobroker|magicbricks|rentmeup\.in|99acres|housing\.com|nestaway|stanzaliving|zolo)';
  social_pattern constant text := '(^|\.)(t\.me|telegram\.me|reddit\.com|facebook\.com|whatsapp\.com|wa\.me|instagram\.com|x\.com|twitter\.com|flatmate\.in)$';
  actor_is_dev boolean := public.is_dev_user();
  bounds jsonb := p_query->'extent';
  filters jsonb := coalesce(p_query->'filters', '{}'::jsonb);
  requested_category private.catalog_category := (p_query->>'category')::private.catalog_category;
  batch_size integer := coalesce((p_query->>'page_size')::integer, 50);
  cursor_value jsonb := nullif(p_query->'cursor', 'null'::jsonb);
  cursor_at timestamptz;
  cursor_key text;
  cursor_sort_value numeric;
  sort_mode text := coalesce(p_query->>'sort', 'recommended');
  include_pins boolean;
  monthly_budget boolean;
  scope jsonb;
  west float8;
  south float8;
  east float8;
  north float8;
  viewport extensions.geometry;
  result jsonb;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['extent', 'filters', 'category', 'page_size', 'cursor', 'sort', 'include_pins']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
    or (p_query ? 'sort' and jsonb_typeof(p_query->'sort') is distinct from 'string')
    or sort_mode not in ('recommended','fresh','monthly_asc','monthly_desc','signing_asc','signing_desc')
    or (p_query ? 'include_pins' and jsonb_typeof(p_query->'include_pins') is distinct from 'boolean')
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe','source_type','has_contact','platform','photo_mode','show_test','has_photos','monthly_budget']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','has_contact','show_test','has_photos','monthly_budget']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'source_type' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('social', 'portal')
      when f.key = 'platform' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in
          ('nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
      when f.key = 'photo_mode' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('with', 'without')
      when f.key = 'move_in_by' then (f.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(f.value) <> 'string'
      else jsonb_typeof(f.value) <> 'string'
    end
  ) or coalesce((filters->>'min_rent')::integer < 0, false)
    or coalesce((filters->>'min_rent')::integer > (filters->>'max_rent')::integer, false)
  then raise exception using errcode = '22023', message = 'Invalid catalog filter value'; end if;

  if filters ?| array['platform', 'photo_mode', 'show_test'] and not actor_is_dev then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  include_pins := coalesce((p_query->>'include_pins')::boolean, true);
  monthly_budget := coalesce((filters->>'monthly_budget')::boolean, false)
    and filters ?| array['min_rent', 'max_rent'];
  west := (bounds->>0)::float8;
  south := (bounds->>1)::float8;
  east := (bounds->>2)::float8;
  north := (bounds->>3)::float8;
  if not (west >= -180 and east <= 180 and south >= -90 and north <= 90
    and east > west and north > south and east - west <= 1 and north - south <= 1)
  then raise exception using errcode = '22023', message = 'Viewport exceeds catalog bounds'; end if;
  viewport := extensions.st_makeenvelope(west, south, east, north, 4326);
  scope := jsonb_build_object('extent', bounds, 'filters', filters, 'category', requested_category);
  -- Keep old recommended cursors valid. Pin inclusion changes only the response projection.
  if sort_mode <> 'recommended' then scope := scope || jsonb_build_object('sort', sort_mode); end if;
  if cursor_value is not null then
    if jsonb_typeof(cursor_value) is distinct from 'object' or cursor_value->'scope' is distinct from scope
      or coalesce(cursor_value->>'key', '') !~ '^(place|vacancy):[0-9a-f-]{36}$'
      or cursor_value->>'sort_at' is null
      or (cursor_value ? 'rank_score' and (
        jsonb_typeof(cursor_value->'rank_score') <> 'number' or cursor_value->>'rank_score' !~ '^[0-9]{1,3}$'
      ))
      or (sort_mode like 'monthly_%' or sort_mode like 'signing_%') and (
        not (cursor_value ? 'sort_value')
        or jsonb_typeof(cursor_value->'sort_value') not in ('null', 'number')
      )
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
    cursor_sort_value := case sort_mode
      when 'recommended' then -coalesce((cursor_value->>'rank_score')::integer, 0)
      when 'fresh' then 0
      else coalesce((cursor_value->>'sort_value')::numeric, 'Infinity'::numeric)
    end;
  end if;

  with filtered as (
    select entry as card, coalesce(case when sort_mode = 'fresh' then entry.posted_at end, entry.sort_at) as sort_at, entry.kind || ':' || entry.id::text as key,
      case when actor_is_dev then platform.name end as platform,
      test_data.is_test, entry.rent_inr, entry.kind, entry.id, entry.rent_basis,
      case when sort_mode = 'recommended' then (
        case when entry.kind = 'vacancy' then 10 + coalesce((
          select max(case
            when p.source_origin in ('tenant','telegram','reddit','facebook','wa_channel') then (case when entry.rent_inr is not null then 60 else 15 end)
            when p.source_origin in ('nobroker','magicbricks','flatmate') then (case when entry.rent_inr is not null then 20 else 5 end)
            else 0
          end)
          from private.room_photos p
          where p.listing_id = entry.id and p.state = 'attached'
            and p.moderation_status = 'approved' and p.quality_score >= 3
        ), 0) else 0 end
        + case when entry.rent_inr is not null then 50 else 0 end
        + case when entry.kind = 'vacancy' and (
          select coalesce(bool_or(c.type = 'deposit'), false) or count(*) >= 2
          from private.listing_charges c where c.listing_id = entry.id and c.amount_inr is not null
        ) then 10 else 0 end
        + case when entry.bhk is not null or entry.furnishing is not null or entry.available_on is not null
          then 5 else 0 end
      ) else 0 end as rank_score
    from private.catalog_entries as entry
    cross join lateral (
      select entry.is_demo is true or (entry.kind = 'vacancy' and exists (
        select 1 from private.listings l where l.id = entry.id and l.is_test
      )) as is_test
    ) as test_data
    cross join lateral (
      select coalesce(substring(entry.source_url from '^https://([^/:?#]+)'), '') as source_host
    ) as source
    cross join lateral (
      select case
        when source.source_host ~* '(^|\.)nobroker\.in$' then 'nobroker'
        when source.source_host ~* '(^|\.)magicbricks\.com$' then 'magicbricks'
        when source.source_host ~* '^rentmeup\.in$' then 'rentmeup'
        when source.source_host ~* '(^|\.)nextflat\.in$' then 'nextflat'
        when source.source_host ~* '(^|\.)(t\.me|telegram\.me|telegram\.org)$' then 'telegram'
        when source.source_host ~* '(^|\.)(reddit\.com|redd\.it)$' then 'reddit'
        when source.source_host ~* '(^|\.)facebook\.com$' then 'facebook'
        when source.source_host ~* '(^|\.)(whatsapp\.com|wa\.me)$' then 'channel'
        when source.source_host ~* '(^|\.)flatmate\.in$' then 'flatmate'
        else 'direct'
      end as name
    ) as platform
    where entry.point operator(extensions.&&) viewport
      and (not test_data.is_test or (actor_is_dev and coalesce((filters->>'show_test')::boolean, false)))
      and (requested_category is null or entry.category = requested_category)
      and (coalesce((filters->>'show_brokers')::boolean, true) or entry.is_broker is distinct from true)
      and (monthly_budget or not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (monthly_budget or not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
      and (not (filters ? 'bhk') or entry.bhk = (filters->>'bhk')::integer)
      and (not (filters ? 'pg_sharing') or entry.pg_sharing = (filters->>'pg_sharing')::integer)
      and (not (filters ? 'gender') or entry.gender = (filters->>'gender')::private.gender
           or entry.gender = 'any')
      and (not (filters ? 'furnishing') or entry.furnishing = (filters->>'furnishing')::private.furnishing)
      and (not (filters ? 'move_in_by') or entry.available_on <= (filters->>'move_in_by')::date)
      and (not coalesce((filters->>'veg_only')::boolean, false) or entry.diet = 'veg_only')
      and (not coalesce((filters->>'no_smoking')::boolean, false) or entry.no_smoking)
      and (not coalesce((filters->>'no_alcohol')::boolean, false) or entry.no_alcohol)
      and (not coalesce((filters->>'attached_washroom')::boolean, false) or entry.attached_washroom)
      and (not (filters ? 'vibe') or entry.vibe = (filters->>'vibe')::private.vibe)
      and (not (filters ? 'platform') or platform.name = filters->>'platform')
      and (not coalesce((filters->>'has_photos')::boolean, false) or (
        entry.kind = 'vacancy' and exists (
          select 1 from private.room_photos p where p.listing_id = entry.id and p.state = 'attached'
            and p.moderation_status = 'approved' and nullif(p.thumbnail_key, '') is not null
        )
      ))
      and (not (filters ? 'photo_mode') or (filters->>'photo_mode' = 'with') = (
        entry.kind = 'vacancy' and exists (
          select 1 from private.room_photos p where p.listing_id = entry.id and p.state = 'attached'
        )
      ))
      and (not (filters ? 'source_type') or (
        entry.kind = 'vacancy' and case filters->>'source_type'
          when 'portal' then source.source_host ~* portal_pattern
          when 'social' then source.source_host !~* portal_pattern
            and (entry.contact_kind in ('tenant_request', 'poster_permission') or source.source_host ~* social_pattern)
        end
      ))
      and (not coalesce((filters->>'has_contact')::boolean, false) or (
        entry.kind = 'vacancy' and (
          entry.contact_kind in ('tenant_request', 'poster_permission')
          or exists (
            select 1 from private.contact_paths cp
            where cp.listing_id = entry.id and cp.revoked_at is null
              and (cp.poster_contact is not null or cp.contact_method_id is not null)
          )
          or exists (
            select 1 from private.ingest_items ii
            where ii.canonical_url = entry.source_url and coalesce(array_length(ii.phone_hashes, 1), 0) > 0
          )
        )
      ))
  ), matching as materialized (
    select f.card, f.sort_at, f.key, f.platform, f.is_test, f.rank_score,
      coalesce(case sort_mode
        when 'recommended' then -f.rank_score
        when 'fresh' then 0
        when 'monthly_asc' then costs.monthly
        when 'monthly_desc' then -costs.monthly
        when 'signing_asc' then costs.signing
        when 'signing_desc' then -costs.signing
      end, 'Infinity'::numeric) as sort_value
    from filtered f
    left join lateral (
      -- Mirror the amounts displayed by Explore's ledger, including partial totals,
      -- basis-matched multipliers and known zero payments.
      with charges as materialized (
        select c.type, c.state, c.amount_inr, c.due, c.first_payment_at_signing,
          c.multiplier_months, c.multiplier_basis
        from private.listing_charges c
        where f.kind = 'vacancy' and c.listing_id = f.id
          and (monthly_budget or sort_mode not in ('recommended','fresh'))
      ), rent as (
        select case when state in ('included', 'zero') then 0 when state = 'amount' then amount_inr end as amount
        from charges where type = 'rent'
      ), totals as (
        select sum(a.amount) filter (where c.due = 'monthly') as monthly,
          coalesce(sum(a.amount) filter (where a.at_signing), 0) as signing,
          max(rent.amount) is not null and f.rent_basis is not null
            and count(distinct c.type) filter (where c.type <> 'rent') = 4
            and not bool_or(
              (c.due is null and a.amount is distinct from 0)
              or (c.due = 'monthly' and c.first_payment_at_signing is null and a.amount is distinct from 0)
              or (a.at_signing and a.amount is null)
            ) as signing_complete
        from charges c
        left join rent on true
        cross join lateral (
          select case
            when c.state in ('included', 'zero') then 0
            when c.state = 'amount' then coalesce(c.amount_inr,
              case when c.multiplier_basis = f.rent_basis then round(rent.amount * c.multiplier_months) end)
          end as amount,
          (c.due = 'signing' or (c.due = 'monthly' and c.first_payment_at_signing is true)) as at_signing
        ) a
      )
      select case when f.rent_inr is not null then greatest(f.rent_inr, totals.monthly) end as monthly,
        case when totals.signing > 0 or totals.signing_complete then totals.signing end as signing
      from totals
      where monthly_budget or sort_mode not in ('recommended','fresh')
    ) costs on true
    where not monthly_budget or (
      costs.monthly is not null
      and (not (filters ? 'min_rent') or costs.monthly >= (filters->>'min_rent')::integer)
      and (not (filters ? 'max_rent') or costs.monthly <= (filters->>'max_rent')::integer)
    )
  ), card_batch as materialized (
    select * from matching
    where cursor_at is null
      or sort_value > cursor_sort_value
      or (sort_value = cursor_sort_value and (sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)))
    order by sort_value, sort_at desc, key
    limit batch_size + 1
  ), card_page as (
    select * from card_batch order by sort_value, sort_at desc, key limit batch_size
  ), pin_batch as materialized (
    select * from matching
    order by sort_value, sort_at desc, key limit 2001
  ), pin_page as (
    select * from pin_batch order by sort_value, sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(
      private.catalog_card(card) || case when actor_is_dev then jsonb_build_object('platform', platform, 'is_test', is_test) else '{}'::jsonb end
      order by sort_value, sort_at desc, key
    ) from card_page), '[]'),
    'pins', case when include_pins and cursor_value is null then coalesce((select jsonb_agg(jsonb_build_object(
      'kind', (card).kind, 'id', (card).id, 'title', (card).title, 'category', (card).category,
      'point', jsonb_build_array(extensions.st_x((card).point), extensions.st_y((card).point)),
      'precision', (card).precision, 'rent_inr', (card).rent_inr, 'rent_basis', (card).rent_basis
    ) order by sort_value, sort_at desc, key) from pin_page), '[]') else '[]'::jsonb end,
    'pins_truncated', case when include_pins and cursor_value is null then (select count(*) > 2000 from pin_batch) else false end,
    'next_cursor', case when (select count(*) > batch_size from card_batch) then (
      select jsonb_build_object('sort_at', sort_at, 'rank_score', rank_score, 'key', key, 'scope', scope)
        || case when sort_mode in ('recommended','fresh') then '{}'::jsonb
             else jsonb_build_object('sort_value', nullif(sort_value, 'Infinity'::numeric)) end
      from card_page order by sort_value desc, sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

create function private.catalog_commute_context(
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
  left join private.commute_versions version on version.is_demo = e.is_demo and version.active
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

-- Preserve the existing two-argument API and its permissions. Keep the third argument
-- required on the overload so PostgREST can resolve legacy calls unambiguously.
create or replace function public.commute_context(p_refs jsonb, p_destination jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.catalog_commute_context(p_refs, p_destination, true, false)
$$;

create function public.commute_context(p_refs jsonb, p_destination jsonb, p_include_pois boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.catalog_commute_context(p_refs, p_destination, coalesce(p_include_pois, true), false)
$$;

create function public.listing_commute_all_hubs(p_ref jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.catalog_commute_context(jsonb_build_array(p_ref), null, true, true)
$$;

grant create on schema public to gjh_geo_reader;
alter function public.commute_context(jsonb,jsonb,boolean) owner to gjh_geo_reader;
alter function public.listing_commute_all_hubs(jsonb) owner to gjh_geo_reader;
revoke create on schema public from gjh_geo_reader;
revoke all on function public.commute_context(jsonb,jsonb,boolean), public.listing_commute_all_hubs(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.commute_context(jsonb,jsonb,boolean), public.listing_commute_all_hubs(jsonb)
  to anon, authenticated;
