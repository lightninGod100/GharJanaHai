insert into private.ingest_sources (kind, handle, label, config, enabled, cadence_minutes, expected_daily)
values ('portal_search', 'rentmeup_pune', 'RentMeUp Pune Rentals',
  jsonb_build_object('url', 'https://rentmeup.in/flats-and-rooms-in-pune', 'access', 'Public listing on RentMeUp'),
  true, 360, 20)
on conflict (kind, handle) do nothing;

alter table private.room_photos drop constraint room_photos_source_origin_check;
alter table private.room_photos add constraint room_photos_source_origin_check
  check (source_origin in ('tenant', 'telegram', 'magicbricks', 'flatmate', 'nobroker', 'reddit',
    'facebook', 'nextflat', 'wa_channel', 'rentmeup'));

create or replace function private.usable_post_url(p_url text)
returns boolean
language sql
immutable
set search_path to ''
as $function$
 select coalesce(p_url~*'(?x)^https://(
   (www\.)?facebook\.com/(groups/[a-z0-9._-]+/|[a-z0-9._-]+/)?(posts|permalink)/([0-9]+|pfbid[a-z0-9]+)
   | (www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?
   | t\.me/(?![sc]/)[a-z0-9_]+/[0-9]+
   | (www\.)?flatmate\.in/(?!flats-for-rent-in-pune/?$)(
       (flat|flatmate|room|pg|listing|detail|property)[^[:space:]?#]* | [^[:space:]?#]+/[0-9]+
     )
   | (www\.)?nobroker\.in/property/[^[:space:]?#]+/detail
   | (www\.)?magicbricks\.com/propertyDetails/[^[:space:]?#]+
   | rentmeup\.in/property/details/[1-9][0-9]*/[a-z0-9-]+
   | (www\.)?nextflat\.in/(listing|flats)/[a-z0-9_-]+
   | (www\.)?whatsapp\.com/channel/[a-z0-9_-]+(/[0-9]+)?
   | (www\.)?zolostays\.com/[^[:space:]?#]{4,}
   | (www\.)?stanzaliving\.com/[^[:space:]?#]{4,}
 )/?$',false)
$function$;

create or replace function private.curation_platform(p_url text, p_kind text, p_handle text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'wa_export' or p_handle ~ '^wa_channel($|_)' then 'channel'
    when host ~* '(^|\.)nobroker\.in$' then 'nobroker'
    when host ~* '(^|\.)magicbricks\.com$' then 'magicbricks'
    when host ~* '^rentmeup\.in$' then 'rentmeup'
    when host ~* '(^|\.)nextflat\.in$' then 'nextflat'
    when host ~* '(^|\.)(t\.me|telegram\.me|telegram\.org)$' then 'telegram'
    when host ~* '(^|\.)(reddit\.com|redd\.it)$' then 'reddit'
    when host ~* '(^|\.)(facebook\.com|fb\.com|fb\.watch)$' then 'facebook'
    when host ~* '(^|\.)(whatsapp\.com|wa\.me)$' then 'channel'
    when host ~* '(^|\.)flatmate\.in$' then 'flatmate'
    when p_kind = 'tg_channel' then 'telegram'
    when p_kind = 'reddit_api' then 'reddit'
    when p_kind = 'chrome_push' and p_handle ~ '^fb_' then 'facebook'
    else coalesce(substring(p_handle from '^(nobroker|magicbricks|nextflat|rentmeup|telegram|reddit|facebook|flatmate)(?:$|[_:-])'), 'direct')
  end
  from (select substring(p_url from '(?i)^https?://([^/:?#@]+)(?:[/:?#]|$)') as host) source
$$;

create or replace function public.listings_needing_photos(p_limit integer default 12)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  with candidates as (
    select l.id, l.posted_at, cp.source_url,
      case
        when cp.source_url ~* '^https://rentmeup\.in/property/details/[1-9][0-9]*/[a-z0-9-]+/?$' then 'rentmeup'
        when cp.source_url ~* '^https://t\.me/' then 'telegram'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nobroker\.in/' then 'nobroker'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nextflat\.in/' then 'nextflat'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*magicbricks\.com/' then 'magicbricks'
      end as source_origin
    from private.listings l
    join private.contact_paths cp on cp.listing_id = l.id and cp.source_url is not null
    where l.state = 'published' and not l.is_demo
      and (l.expires_at is null or l.expires_at > now())
      and not exists (select 1 from private.room_photos p where p.listing_id = l.id)
  ), batch as (
    select distinct on (id) id, posted_at, source_url, source_origin,
      case source_origin when 'telegram' then 1 when 'nobroker' then 2 when 'nextflat' then 3 else 4 end as priority
    from candidates where source_origin is not null
    order by id, priority, source_url
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'source_url', source_url, 'source_origin', source_origin)
    order by priority, posted_at desc, id
  ), '[]'::jsonb)
  from (
    select * from batch order by priority, posted_at desc, id
    limit least(greatest(coalesce(p_limit, 12), 1), 30)
  ) limited;
$function$;

create or replace function public.record_photo_rejection(
  p_listing uuid, p_source_origin text, p_status text, p_source_image_url text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
begin
  if p_status is null or p_status not in ('flagged_nsfw','rejected_quality','no_photo_found')
    or p_source_origin is null or p_source_origin not in ('telegram','magicbricks','flatmate','nobroker','reddit','facebook','nextflat','wa_channel','rentmeup')
  then raise exception using errcode = '22023', message = 'Invalid photo rejection'; end if;

  insert into private.room_photos (
    id, listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    reserved_until, cleaned_at, source_origin, quality_score, moderation_status, source_image_url
  ) values (
    new_id, p_listing, null, 'withdrawn', 'rejected/' || new_id || '/t', 'rejected/' || new_id || '/d',
    repeat('0', 64), repeat('0', 64), now(), now(), p_source_origin, 1, p_status, left(coalesce(p_source_image_url, ''), 500)
  );
  return true;
end;
$$;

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
  cursor_rank_score integer;
  scope jsonb;
  west float8;
  south float8;
  east float8;
  north float8;
  viewport extensions.geometry;
  result jsonb;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['extent', 'filters', 'category', 'page_size', 'cursor']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe','source_type','has_contact','platform','photo_mode','show_test']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','has_contact','show_test']) then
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

  west := (bounds->>0)::float8;
  south := (bounds->>1)::float8;
  east := (bounds->>2)::float8;
  north := (bounds->>3)::float8;
  if not (west >= -180 and east <= 180 and south >= -90 and north <= 90
    and east > west and north > south and east - west <= 1 and north - south <= 1)
  then raise exception using errcode = '22023', message = 'Viewport exceeds catalog bounds'; end if;
  viewport := extensions.st_makeenvelope(west, south, east, north, 4326);
  scope := jsonb_build_object('extent', bounds, 'filters', filters, 'category', requested_category);
  if cursor_value is not null then
    if jsonb_typeof(cursor_value) is distinct from 'object' or cursor_value->'scope' is distinct from scope
      or coalesce(cursor_value->>'key', '') !~ '^(place|vacancy):[0-9a-f-]{36}$'
      or cursor_value->>'sort_at' is null
      or (cursor_value ? 'rank_score' and (
        jsonb_typeof(cursor_value->'rank_score') <> 'number' or cursor_value->>'rank_score' !~ '^[0-9]{1,3}$'
      ))
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
    cursor_rank_score := coalesce((cursor_value->>'rank_score')::integer, 0);
  end if;

  with matching as materialized (
    select entry as card, entry.sort_at, entry.kind || ':' || entry.id::text as key,
      case when actor_is_dev then platform.name end as platform,
      test_data.is_test,
      (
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
      ) as rank_score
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
      and (not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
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
  ), card_batch as materialized (
    select * from matching
    where cursor_at is null
      or rank_score < cursor_rank_score
      or (rank_score = cursor_rank_score and (sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)))
    order by rank_score desc, sort_at desc, key
    limit batch_size + 1
  ), card_page as (
    select * from card_batch order by rank_score desc, sort_at desc, key limit batch_size
  ), pin_batch as materialized (
    select * from matching where cursor_value is null
    order by rank_score desc, sort_at desc, key limit 2001
  ), pin_page as (
    select * from pin_batch order by rank_score desc, sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(
      private.catalog_card(card) || case when actor_is_dev then jsonb_build_object('platform', platform, 'is_test', is_test) else '{}'::jsonb end
      order by rank_score desc, sort_at desc, key
    ) from card_page), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', (card).kind, 'id', (card).id, 'title', (card).title, 'category', (card).category,
      'point', jsonb_build_array(extensions.st_x((card).point), extensions.st_y((card).point)),
      'precision', (card).precision, 'rent_inr', (card).rent_inr, 'rent_basis', (card).rent_basis
    ) order by rank_score desc, sort_at desc, key) from pin_page), '[]'),
    'pins_truncated', (select count(*) > 2000 from pin_batch),
    'next_cursor', case when (select count(*) > batch_size from card_batch) then (
      select jsonb_build_object('sort_at', sort_at, 'rank_score', rank_score, 'key', key, 'scope', scope)
      from card_page order by rank_score asc, sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

create or replace function public.list_curation_v2(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  requested_status text := coalesce(nullif(p_query->>'status', ''), 'pending');
  requested_platform text := nullif(p_query->>'platform', '');
  requested_flag text := nullif(p_query->>'flag', '');
  search_text text := nullif(btrim(p_query->>'q'), '');
  search_pattern text;
  include_test boolean;
  page_size int;
  cursor_at timestamptz;
  cursor_id uuid;
begin
  if not private.is_curator(actor) then raise exception using errcode='42501', message='Curator access required'; end if;
  if p_query ? 'show_test' and jsonb_typeof(p_query->'show_test') is distinct from 'boolean' then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  include_test := coalesce((p_query->>'show_test')::boolean, false);
  page_size := coalesce((p_query->>'limit')::int, 30);
  cursor_at := (p_query#>>'{cursor,created_at}')::timestamptz;
  cursor_id := (p_query#>>'{cursor,id}')::uuid;
  if requested_status not in ('pending', 'needs_changes', 'approved', 'dismissed', 'expired', 'all')
     or requested_platform not in ('nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
     or page_size not between 1 and 50
     or (cursor_at is null) <> (cursor_id is null) then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  search_pattern := '%' || replace(replace(replace(search_text, '!', '!!'), '%', '!%'), '_', '!_') || '%';

  return (
    with visible as (
      select sr.id, sr.state, sr.reason, sr.input_kind, issues.flags, sr.preview, sr.listing_id, sr.created_at,
        case when sr.assigned_to = actor then sr.reviewer_contact end as reviewer_contact,
        sr.state = 'pending' and sr.reviewer_contact is not null and sr.assigned_to is null as claimable,
        source.platform, case when source.platform = 'channel' then 'Channel'
          else regexp_replace(s.label, 'whatsapp', 'Channel', 'gi') end as source_label,
        loc.name as locality_name, loc.id as locality_id, urls.canonical_url, test_data.is_test,
        dates.posted_at, expiry.is_expired
      from private.share_requests sr
      left join private.ingest_items i on i.id = sr.ingest_item_id
      left join private.ingest_sources s on s.id = i.source_id
      left join private.localities loc on loc.id = (sr.preview->>'locality_id')::uuid
      left join private.listings l on l.id = sr.listing_id
      left join private.hunt_items lead on lead.id = sr.lead_id
      left join private.user_profiles submitter on submitter.user_id = sr.owner_id
      left join private.user_profiles lead_owner on lead_owner.user_id = lead.owner_id
      cross join lateral (select coalesce(i.canonical_url, sr.preview->>'source_url') as canonical_url) urls
      cross join lateral (select private.curation_platform(urls.canonical_url, s.kind, s.handle) as platform) source
      cross join lateral (
        select coalesce(l.is_test or l.is_demo, false)
          or (sr.ingest_item_id is null and coalesce(submitter.email ilike '%@example.invalid', false))
          or coalesce(lead_owner.email ilike '%@example.invalid', false)
          or coalesce(urls.canonical_url ~* 'example\.invalid', false)
          or coalesce((sr.preview->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
      ) test_data
      cross join lateral (
        select coalesce(i.posted_at, (sr.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata') as posted_at
      ) dates
      cross join lateral (
        select sr.state in ('pending', 'needs_changes')
          and dates.posted_at is not null
          and dates.posted_at < now() - interval '29 days' as is_expired
      ) expiry
      cross join lateral (
        select case when expiry.is_expired and array_position(sr.flags, 'expired') is null
          then array_append(sr.flags, 'expired') else sr.flags end as flags
      ) issues
      where (include_test or not test_data.is_test)
        and sr.state in ('pending', 'needs_changes', 'approved', 'dismissed')
        and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
    ), status_rows as (
      select * from visible
      where case requested_status
        when 'pending' then state = 'pending' and not is_expired
        when 'needs_changes' then state = 'needs_changes' and not is_expired
        when 'approved' then state = 'approved'
        when 'dismissed' then state = 'dismissed'
        when 'expired' then is_expired
        when 'all' then true
      end
    ), search_rows as (
      select * from status_rows
      where (search_pattern is null
          or preview->>'title' ilike search_pattern escape '!'
          or locality_name ilike search_pattern escape '!'
          or canonical_url ilike search_pattern escape '!'
          or preview->>'source_url' ilike search_pattern escape '!')
    ), filtered as (
      select * from search_rows
      where (requested_platform is null or platform = requested_platform)
        and (requested_flag is null or requested_flag = any(flags))
    ), window_rows as (
      select * from filtered
      where cursor_at is null or (created_at, id) < (cursor_at, cursor_id)
      order by created_at desc, id desc
      limit page_size + 1
    ), page as (
      select * from window_rows order by created_at desc, id desc limit page_size
    ), flag_counts as (
      select flag, count(distinct search_rows.id) as count
      from search_rows cross join lateral unnest(flags) as issue(flag)
      where (requested_platform is null or platform = requested_platform)
      group by flag
    ), platform_counts as (
      select platform, count(distinct id) as count
      from search_rows
      where (requested_flag is null or requested_flag = any(flags))
      group by platform
    )
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg((to_jsonb(p) - 'locality_id' - 'is_expired') ||
        jsonb_build_object('duplicates', (
          select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]')
          from (
            select distinct v.id, v.title from private.visible_vacancies v
            where v.source_url is not null
              and lower(rtrim(v.source_url, '/')) in (
                lower(rtrim(p.canonical_url, '/')),
                lower(rtrim(p.preview->>'source_url', '/'))
              )
              and v.id is distinct from p.listing_id
              and (include_test or (not v.is_demo and not exists (
                select 1 from private.listings l where l.id = v.id and l.is_test
              )))
            order by v.id limit 5
          ) candidate
        )) order by p.created_at desc, p.id desc), '[]') from page p),
      'next_cursor', case when (select count(*) from window_rows) > page_size then (
        select jsonb_build_object('created_at', created_at, 'id', id)
        from page order by created_at, id limit 1
      ) end,
      'counts', (select jsonb_build_object(
        'pending', count(*) filter (where state = 'pending' and not is_expired),
        'needs_changes', count(*) filter (where state = 'needs_changes' and not is_expired),
        'approved', count(*) filter (where state = 'approved'),
        'dismissed', count(*) filter (where state = 'dismissed'),
        'expired', count(*) filter (where is_expired),
        'filtered_total', (select count(*) from filtered)
      ) from visible),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f),
      'available_platforms', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc)
    )
  );
end
$$;
