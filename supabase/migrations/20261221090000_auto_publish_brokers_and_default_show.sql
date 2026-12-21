-- Replace the existing definitions to preserve ownership and grants.
create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or not (item.flags <@ array['broker'])
    or item.share_request_id is null or item.posted_at is null or item.posted_at > now()
    or item.posted_at < now() - interval '29 days'
    or (p_rechecked_date is null and (not item.would_auto_publish or item.seen_at < now() - interval '15 minutes'))
    or (p_rechecked_date is not null and (p_rechecked_date > now() or p_rechecked_date < now() - interval '29 days'
      or private.kolkata_day(p_rechecked_date) <> private.kolkata_day(item.posted_at)))
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.paused_reason is null
    and (source.enabled or (item.run_id is null and p_rechecked_date is null and (
      (source.kind = 'chrome_push' and source.handle = 'fb_chrome_pune')
      or (source.kind = 'wa_export' and source.handle = 'wa_channel_pune')
      or (source.kind = 'reddit_api' and source.handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
    )))
    and source.kind in ('portal_search','reddit_api','tg_channel','wa_export','chrome_push');
  if not found then return null; end if;

  perform 1 from private.share_requests request where request.id=item.share_request_id
    and request.ingest_item_id=item.id and request.state='pending' and request.flags <@ array['broker']
    and request.preview->>'source_url'=item.canonical_url
    and (request.preview->>'posted_on')::date=private.kolkata_day(item.posted_at)
    and exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000)
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;

create or replace function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  portal_pattern constant text := '(nobroker|magicbricks|99acres|housing\.com|nestaway|stanzaliving|zolo)';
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
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe','source_type','has_contact','platform','photo_mode']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','has_contact']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'source_type' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('social', 'portal')
      when f.key = 'platform' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in
          ('nobroker', 'magicbricks', 'nextflat', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
      when f.key = 'photo_mode' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('with', 'without')
      when f.key = 'move_in_by' then (f.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(f.value) <> 'string'
      else jsonb_typeof(f.value) <> 'string'
    end
  ) or coalesce((filters->>'min_rent')::integer < 0, false)
    or coalesce((filters->>'min_rent')::integer > (filters->>'max_rent')::integer, false)
  then raise exception using errcode = '22023', message = 'Invalid catalog filter value'; end if;

  if filters ?| array['platform', 'photo_mode'] and not actor_is_dev then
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
      select coalesce(substring(entry.source_url from '^https://([^/:?#]+)'), '') as source_host
    ) as source
    cross join lateral (
      select case
        when source.source_host ~* '(^|\.)nobroker\.in$' then 'nobroker'
        when source.source_host ~* '(^|\.)magicbricks\.com$' then 'magicbricks'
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
      private.catalog_card(card) || case when actor_is_dev then jsonb_build_object('platform', platform) else '{}'::jsonb end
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
