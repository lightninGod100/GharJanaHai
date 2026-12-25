create index if not exists ingest_items_contactable_url_idx
  on private.ingest_items (canonical_url)
  where canonical_url is not null and coalesce(array_length(phone_hashes, 1), 0) > 0;

-- Keep these aliases in sync with normalizeLocation in Explore.
create or replace function private.normalize_location(value text)
returns text language sql immutable strict parallel safe set search_path = '' as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(trim(regexp_replace(lower(value), '[^a-z0-9]+', ' ', 'g')),
          E'\\yph\\y', 'phase', 'g'),
        E'\\yvadgaon\\y', 'wadgaon', 'g'),
      E'\\yhinjawadi\\y', 'hinjewadi', 'g'),
    E'\\ynibm road\\y', 'nibm', 'g')
$$;

revoke all on function private.normalize_location(text) from public;
grant execute on function private.normalize_location(text) to gjh_catalog_reader;

create or replace function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  portal_pattern constant text := '(nobroker|magicbricks|rentmeup\.in|99acres|housing\.com|nestaway|stanzaliving|zolo)';
  social_pattern constant text := '(^|\.)(t\.me|telegram\.me|reddit\.com|facebook\.com|whatsapp\.com|wa\.me|instagram\.com|x\.com|twitter\.com|flatmate\.in)$';
  actor_is_dev boolean := public.is_dev_user();
  bounds jsonb := p_query->'extent';
  filters jsonb := coalesce(p_query->'filters', '{}'::jsonb);
  requested_category private.catalog_category;
  requested_categories private.catalog_category[];
  location_filter jsonb := filters->'locations';
  location_terms text[];
  furnishing_filter jsonb := filters->'furnishing';
  furnishing_values private.furnishing[];
  include_unknown_furnishing boolean := false;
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
    or (p_query - array['extent', 'filters', 'category', 'categories', 'page_size', 'cursor', 'sort', 'include_pins']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
    or (p_query ? 'sort' and jsonb_typeof(p_query->'sort') is distinct from 'string')
    or sort_mode not in ('recommended','fresh','monthly_asc','monthly_desc','signing_asc','signing_desc')
    or (p_query ? 'include_pins' and jsonb_typeof(p_query->'include_pins') is distinct from 'boolean')
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','locations','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe','source_type','has_contact','platform','photo_mode','show_test','has_photos','monthly_budget']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','has_contact','show_test','has_photos','monthly_budget']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'locations' then jsonb_typeof(f.value) is distinct from 'array'
      when f.key = 'furnishing' then jsonb_typeof(f.value) not in ('string', 'array')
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

  if p_query ? 'categories' then
    if jsonb_typeof(p_query->'categories') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Invalid catalog categories';
    end if;
    if jsonb_array_length(p_query->'categories') not between 1 and 3
      or exists (
        select 1 from jsonb_array_elements(p_query->'categories') as c(value)
        where jsonb_typeof(c.value) <> 'string' or c.value #>> '{}' not in ('room', 'flat', 'pg')
      )
      or (select count(distinct c.value) from jsonb_array_elements(p_query->'categories') as c(value))
        <> jsonb_array_length(p_query->'categories')
    then raise exception using errcode = '22023', message = 'Invalid catalog categories'; end if;

    select array_agg(c.value::private.catalog_category)
      into requested_categories
    from jsonb_array_elements_text(p_query->'categories') as c(value);
  else
    requested_category := (p_query->>'category')::private.catalog_category;
  end if;

  if location_filter is not null then
    if jsonb_array_length(location_filter) not between 1 and 20 or exists (
      select 1 from jsonb_array_elements(location_filter) as loc(value)
      where jsonb_typeof(loc.value) <> 'string'
        or char_length(loc.value #>> '{}') > 120
        or (loc.value #>> '{}') !~ '[^[:space:]]'
    )
    then raise exception using errcode = '22023', message = 'Invalid catalog locations'; end if;

    select array_agg(distinct normalized.term) into location_terms
    from jsonb_array_elements_text(location_filter) as loc(value)
    cross join lateral (select private.normalize_location(loc.value) as term) as normalized
    where normalized.term <> '';
  end if;

  if furnishing_filter is not null then
    if jsonb_typeof(furnishing_filter) = 'string' then
      furnishing_filter := jsonb_build_array(furnishing_filter);
    end if;
    if jsonb_array_length(furnishing_filter) = 0 or exists (
      select 1 from jsonb_array_elements(furnishing_filter) as f(value)
      where jsonb_typeof(f.value) <> 'string'
        or f.value #>> '{}' not in ('unfurnished', 'semi_furnished', 'furnished', 'unknown')
    )
    then raise exception using errcode = '22023', message = 'Invalid catalog furnishing'; end if;

    select array_agg(nullif(f.value, 'unknown')::private.furnishing)
        filter (where f.value <> 'unknown'), bool_or(f.value = 'unknown')
      into furnishing_values, include_unknown_furnishing
    from jsonb_array_elements_text(furnishing_filter) as f(value);
  end if;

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
  if requested_categories is not null then
    scope := scope || jsonb_build_object('categories', p_query->'categories');
  end if;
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
      and case when requested_categories is not null then entry.category = any(requested_categories)
        else requested_category is null or entry.category = requested_category end
      and (location_terms is null or exists (
        select 1 from unnest(location_terms) as loc(term)
        where ' ' || private.normalize_location(coalesce(entry.locality, '') || ' ' || coalesce(entry.title, ''))
          like '% ' || loc.term || '%'
      ))
      and (coalesce((filters->>'show_brokers')::boolean, true) or entry.is_broker is distinct from true)
      and (monthly_budget or not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (monthly_budget or not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
      and (not (filters ? 'bhk') or entry.bhk = (filters->>'bhk')::integer)
      and (not (filters ? 'pg_sharing') or entry.pg_sharing = (filters->>'pg_sharing')::integer)
      and (not (filters ? 'gender') or entry.gender = (filters->>'gender')::private.gender
           or entry.gender = 'any')
      and (furnishing_filter is null or entry.furnishing = any(furnishing_values)
        or (include_unknown_furnishing and entry.furnishing is null))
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
            where ii.canonical_url = entry.source_url and ii.canonical_url is not null
              and coalesce(array_length(ii.phone_hashes, 1), 0) > 0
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
    'total_vacancies', case when cursor_value is null then (select count(*) filter (where (card).kind = 'vacancy') from matching) end,
    'total_places', case when cursor_value is null then (select count(*) filter (where (card).kind = 'place') from matching) end,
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
