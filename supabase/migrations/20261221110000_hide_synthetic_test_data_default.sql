-- The commute RPC reads catalog_entries as this restricted role.
grant execute on function public.is_dev_user() to gjh_geo_reader;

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
  where city.slug = 'pune'::text
    and city.public_enabled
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
where city.slug = 'pune' and city.public_enabled and p.category = 'pg' and p.is_public
  and (not p.is_demo or public.is_dev_user())
  and not exists (select 1 from private.visible_vacancies as v where v.property_id = p.id);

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
          ('nobroker', 'magicbricks', 'nextflat', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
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

-- Replace the original signatures so PostgREST can resolve calls with omitted arguments.
drop function public.dev_listing_review_queue();
drop function public.dev_listing_report_queue();

create function public.dev_listing_review_queue(p_include_test boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode='42501',message='Dev access required'; end if;
  with findings as (
    select listing_id,source_url,final_url,checked_at,reason,revision from private.listing_reviews
      where reason<>'rental_detail_seen' and kept_at is null
    union all
    select listing_id,source_url,destination,checked_at,reason,revision from private.live_listing_checks
      where reason is not null and kept_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('listing_id',f.listing_id,'title',l.title,'reason',f.reason,
    'source_url',f.source_url,'final_url',f.final_url,'checked_at',f.checked_at,'revision',f.revision,
    'is_test',l.is_test or l.is_demo)
    order by f.checked_at desc,f.listing_id),'[]'::jsonb) into result
  from findings f join private.listings l on l.id=f.listing_id
  where l.state='published' and l.expires_at>now() and (p_include_test or (not l.is_test and not l.is_demo))
    and (l.is_test or private.is_curator(auth.uid()))
    and (f.source_url is null or exists (select 1 from private.contact_paths cp where cp.listing_id=l.id
      and cp.kind='source_url' and cp.source_url=f.source_url and cp.revoked_at is null and cp.verified_at is not null));
  return result;
end
$$;

create function public.dev_listing_report_queue(p_include_test boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode = '42501', message = 'Dev access required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', report.id, 'listing_id', report.listing_id, 'kind', report.kind, 'reason', report.reason,
    'title', listing.title, 'created_at', report.created_at, 'is_test', test_data.is_test,
    'listing_available', listing.state = 'published' and coalesce(listing.expires_at > now(), false)
  ) order by report.created_at desc, report.id), '[]'::jsonb) into result
  from private.listing_reports report join private.listings listing on listing.id = report.listing_id
  left join auth.users reporter on reporter.id = report.reporter_id
  cross join lateral (
    select listing.is_test or listing.is_demo
      or coalesce(reporter.email ilike '%@example.invalid', false) as is_test
  ) test_data
  where report.state = 'pending' and (listing.is_test or private.is_curator(auth.uid()))
    and (p_include_test or not test_data.is_test);
  return result;
end
$$;

revoke all on function public.dev_listing_review_queue(boolean), public.dev_listing_report_queue(boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.dev_listing_review_queue(boolean), public.dev_listing_report_queue(boolean)
  to authenticated;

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
  if requested_status not in ('pending', 'needs_changes', 'approved', 'all')
     or requested_platform not in ('nobroker', 'magicbricks', 'nextflat', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
     or page_size not between 1 and 50
     or (cursor_at is null) <> (cursor_id is null) then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  search_pattern := '%' || replace(replace(replace(search_text, '!', '!!'), '%', '!%'), '_', '!_') || '%';

  return (
    with visible as (
      select sr.id, sr.state, sr.input_kind, sr.flags, sr.preview, sr.listing_id, sr.created_at,
        case when sr.assigned_to = actor then sr.reviewer_contact end as reviewer_contact,
        sr.state = 'pending' and sr.reviewer_contact is not null and sr.assigned_to is null as claimable,
        source.platform, case when source.platform = 'channel' then 'Channel'
          else regexp_replace(s.label, 'whatsapp', 'Channel', 'gi') end as source_label,
        loc.name as locality_name, loc.id as locality_id, urls.canonical_url, test_data.is_test,
        coalesce(i.posted_at, (sr.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata') as posted_at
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
          or coalesce(submitter.email ilike '%@example.invalid', false)
          or coalesce(lead_owner.email ilike '%@example.invalid', false)
          or coalesce(urls.canonical_url ~* 'example\.invalid', false)
          or coalesce((sr.preview->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
      ) test_data
      where (include_test or not test_data.is_test)
        and sr.state in ('pending', 'needs_changes', 'approved')
        and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
    ), status_rows as (
      select * from visible where requested_status = 'all' or state = requested_status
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
      'items', (select coalesce(jsonb_agg((to_jsonb(p) - 'locality_id') ||
        jsonb_build_object('duplicates', (
          select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]')
          from (
            select distinct v.id, v.title from private.visible_vacancies v
            where (
              (v.locality_id = p.locality_id and v.category::text = p.preview->>'category'
                and (lower(v.title) = lower(p.preview->>'title') or v.rent_inr in (
                  select (x->>'amount_inr')::integer from jsonb_array_elements(coalesce(p.preview->'charges', '[]')) x
                  where x->>'type' = 'rent'
                )))
              or v.source_url in (p.canonical_url, p.preview->>'source_url')
            ) and v.id is distinct from p.listing_id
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
        'pending', count(*) filter (where state = 'pending'),
        'needs_changes', count(*) filter (where state = 'needs_changes'),
        'approved', count(*) filter (where state = 'approved'),
        'filtered_total', (select count(*) from filtered)
      ) from visible),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f),
      'available_platforms', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc)
    )
  );
end
$$;

-- Keep listing analytics and owner reports behind the same listing visibility boundary.
create or replace function public.listing_view_count(p_listing_kind text, p_listing_id uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((
    select counts.total_views from private.listing_view_counts counts
    join private.catalog_entries entry on entry.kind = counts.listing_kind and entry.id = counts.listing_id
    where entry.kind = p_listing_kind and entry.id = p_listing_id
  ), 0);
$$;

create or replace function public.hot_listings(p_limit integer default 6)
returns table (listing_kind text, listing_id uuid, total_views integer, last_viewed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select counts.listing_kind, counts.listing_id, counts.total_views, counts.last_viewed_at
  from private.listing_view_counts as counts
  join private.catalog_entries entry on entry.kind = counts.listing_kind and entry.id = counts.listing_id
  order by counts.total_views desc, counts.last_viewed_at desc
  limit least(greatest(coalesce(p_limit, 6), 1), 24);
$$;

create or replace function public.list_reports()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'listing_id', r.listing_id, 'title', l.title,
    'kind', r.kind, 'reason', r.reason) order by r.created_at desc), '[]')
  from private.listing_reports r join private.listings l on l.id = r.listing_id
  left join auth.users reporter on reporter.id = r.reporter_id
  where r.state = 'pending' and (l.owner_id = private.hunt_actor() or private.is_curator(private.hunt_actor()))
    and not l.is_test and not l.is_demo and not coalesce(reporter.email ilike '%@example.invalid', false)
$$;

drop function public.curator_incomplete_ingest();
create function public.curator_incomplete_ingest(p_include_test boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.seen_at desc), '[]'::jsonb) into result from (
    select i.id, s.label as source, i.canonical_url, i.flags, i.seen_at, left(i.raw_text, 500) as excerpt,
      test_data.is_test
    from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
    cross join lateral (
      select coalesce(i.canonical_url ~* 'example\.invalid', false)
        or coalesce((i.extraction->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
    ) test_data
    where i.stage in ('extracted', 'failed') and i.share_request_id is null and i.purge_after > now()
      and (p_include_test or not test_data.is_test)
    order by i.seen_at desc, i.id limit 100
  ) recent;
  return result;
end
$$;
revoke all on function public.curator_incomplete_ingest(boolean) from public, anon, authenticated, service_role;
grant execute on function public.curator_incomplete_ingest(boolean) to authenticated;
