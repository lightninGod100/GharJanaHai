begin;

create or replace function public.list_curation_v2(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  requested_status text := coalesce(nullif(p_query->>'status', ''), 'pending');
  requested_platform text := nullif(p_query->>'platform', '');
  requested_city text := nullif(p_query->>'city', '');
  requested_sort text := coalesce(nullif(p_query->>'sort', ''), 'fetched_desc');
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
  page_size := coalesce((p_query->>'limit')::int, (p_query->>'page_size')::int, 20);
  cursor_at := coalesce((p_query#>>'{cursor,sort_at}')::timestamptz,
    (p_query#>>'{cursor,created_at}')::timestamptz);
  cursor_id := (p_query#>>'{cursor,id}')::uuid;
  if requested_status not in ('pending', 'needs_changes', 'approved', 'dismissed', 'expired', 'all')
     or requested_platform not in ('nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
     or requested_sort not in ('fetched_desc', 'fetched_asc')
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
        source.platform, s.label as source_label,
        loc.name as locality_name, loc.id as locality_id, urls.canonical_url, test_data.is_test,
        city.slug as city, dates.posted_at, coalesce(i.seen_at, sr.created_at) as fetched_at, expiry.is_expired
      from private.share_requests sr
      left join private.ingest_items i on i.id = sr.ingest_item_id
      left join private.ingest_sources s on s.id = i.source_id
      left join private.localities loc on loc.id = (sr.preview->>'locality_id')::uuid
      left join private.listings l on l.id = sr.listing_id
      left join private.localities listing_loc on listing_loc.id = l.locality_id
      left join private.cities city on city.id = coalesce(listing_loc.city_id, loc.city_id, s.city_id)
      left join private.hunt_items lead on lead.id = sr.lead_id
      left join private.user_profiles submitter on submitter.user_id = sr.owner_id
      left join private.user_profiles lead_owner on lead_owner.user_id = lead.owner_id
      cross join lateral (select coalesce(i.canonical_url, sr.preview->>'source_url') as canonical_url) urls
      cross join lateral (select case
        when i.platform is not null and (i.canonical_url is not null or urls.canonical_url is null) then i.platform
        when urls.canonical_url is null and s.id is null then 'direct'
        else private.curation_platform(urls.canonical_url, s.kind, s.handle) end as platform) source
      cross join lateral (
        select coalesce(i.is_synthetic, false) or coalesce(l.is_test or l.is_demo, false)
          or (sr.ingest_item_id is null and coalesce(submitter.email ilike '%@example.invalid', false))
          or coalesce(lead_owner.email ilike '%@example.invalid', false)
          or (i.canonical_url is null and coalesce(urls.canonical_url ~* 'example\.invalid', false))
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
        and (cursor_at is null
        or (requested_sort = 'fetched_desc' and (coalesce(i.seen_at, sr.created_at), sr.id) < (cursor_at, cursor_id))
        or (requested_sort = 'fetched_asc' and (coalesce(i.seen_at, sr.created_at), sr.id) > (cursor_at, cursor_id)))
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
        and (requested_city is null or city = requested_city)
    ), window_rows as (
      select * from filtered
      order by
        case when requested_sort = 'fetched_desc' then fetched_at end desc,
        case when requested_sort = 'fetched_desc' then id end desc,
        case when requested_sort = 'fetched_asc' then fetched_at end asc,
        case when requested_sort = 'fetched_asc' then id end asc
      limit page_size + 1
    ), page as (
      select * from window_rows
      order by
        case when requested_sort = 'fetched_desc' then fetched_at end desc,
        case when requested_sort = 'fetched_desc' then id end desc,
        case when requested_sort = 'fetched_asc' then fetched_at end asc,
        case when requested_sort = 'fetched_asc' then id end asc
      limit page_size
    ), page_urls as (
      select lower(rtrim(canonical_url, '/')) as url from page
      union select lower(rtrim(preview->>'source_url', '/')) from page
    ), matches as materialized (
      -- Resolve the whole page against catalog facts once, retaining live visibility checks.
      select v.id, v.title, u.url
      from private.discover_vacancies v
      join page_urls u on u.url = lower(rtrim(v.source_url, '/'))
      where include_test or not v.is_test
    ), flag_counts as (
      select flag, count(distinct search_rows.id) as count
      from search_rows cross join lateral unnest(flags) as issue(flag)
      where (requested_platform is null or platform = requested_platform)
        and (requested_city is null or city = requested_city)
      group by flag
    ), platform_counts as (
      select platform, count(distinct id) as count
      from search_rows
      where (requested_flag is null or requested_flag = any(flags))
        and (requested_city is null or city = requested_city)
      group by platform
    ), city_counts as (
      select city, count(*) as count
      from search_rows
      where city is not null
        and (requested_platform is null or platform = requested_platform)
        and (requested_flag is null or requested_flag = any(flags))
      group by city
    )
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg((to_jsonb(p) - 'locality_id' - 'is_expired') ||
        jsonb_build_object('source_label', case when p.platform = 'channel' then 'Channel'
          else regexp_replace(p.source_label, 'whatsapp', 'Channel', 'gi') end, 'duplicates', (
          select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]')
          from (
            select distinct v.id, v.title from matches v
            where v.url in (
                lower(rtrim(p.canonical_url, '/')),
                lower(rtrim(p.preview->>'source_url', '/'))
              )
              and v.id is distinct from p.listing_id
            order by v.id limit 5
          ) candidate
        )) order by
        case when requested_sort = 'fetched_desc' then p.fetched_at end desc,
        case when requested_sort = 'fetched_desc' then p.id end desc,
        case when requested_sort = 'fetched_asc' then p.fetched_at end asc,
        case when requested_sort = 'fetched_asc' then p.id end asc), '[]') from page p),
      'next_cursor', case when (select count(*) from window_rows) > page_size then (
        select jsonb_build_object('sort_at', fetched_at, 'created_at', created_at, 'id', id)
        from page
        order by
          case when requested_sort = 'fetched_desc' then fetched_at end asc,
          case when requested_sort = 'fetched_desc' then id end asc,
          case when requested_sort = 'fetched_asc' then fetched_at end desc,
          case when requested_sort = 'fetched_asc' then id end desc
        limit 1
      ) end,
      'counts', case when cursor_id is null then (select jsonb_build_object(
        'pending', count(*) filter (where state = 'pending' and not is_expired),
        'needs_changes', count(*) filter (where state = 'needs_changes' and not is_expired),
        'approved', count(*) filter (where state = 'approved'),
        'dismissed', count(*) filter (where state = 'dismissed'),
        'expired', count(*) filter (where is_expired),
        'filtered_total', (select count(*) from filtered)
      ) from visible where requested_city is null or city = requested_city) end,
      'available_flags', case when cursor_id is null then (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f) else '[]'::jsonb end,
      'available_platforms', case when cursor_id is null then (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc) else '[]'::jsonb end,
      'available_cities', case when cursor_id is null then (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc) else '[]'::jsonb end
    )
  );
end
$$;

-- Keep badge and queue eligibility identical. Fetch excerpts only for the returned page.
create or replace view private.curation_incomplete as
select i.id, s.label as source, i.canonical_url, i.flags, i.seen_at,
  test_data.is_test, c.slug as city
from private.ingest_items i
join private.ingest_sources s on s.id = i.source_id
join private.cities c on c.id = s.city_id
cross join lateral (
  select i.is_synthetic
    or coalesce((i.extraction->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
) test_data
where i.stage in ('extracted', 'failed') and i.share_request_id is null and i.purge_after > now()
  and not (i.stage = 'extracted' and i.flags @> array['low_detail_no_rent']
    and i.seen_at <= now() - interval '7 days');
revoke all on private.curation_incomplete from public, anon, authenticated, service_role;

drop function if exists public.curator_incomplete_ingest(boolean, text, text, text);
create or replace function public.curator_incomplete_ingest(
  p_include_test boolean, p_city text, p_flag text default null, p_sort text default 'fetched_desc',
  p_limit integer default 20, p_offset integer default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  requested_sort text := coalesce(nullif(p_sort, ''), 'fetched_desc');
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset < 0
    or requested_sort not in ('fetched_desc', 'fetched_asc') then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  return (
    with visible as (
      select * from private.curation_incomplete where p_include_test or not is_test
    ), city_rows as (
      select * from visible where p_city is null or city = p_city
    ), filtered as (
      select * from city_rows where nullif(p_flag, '') is null or p_flag = any(flags)
    ), batch as materialized (
      select * from filtered
      order by
        case when requested_sort = 'fetched_desc' then seen_at end desc,
        case when requested_sort = 'fetched_desc' then id end desc,
        case when requested_sort = 'fetched_asc' then seen_at end asc,
        case when requested_sort = 'fetched_asc' then id end asc
      limit p_limit + 1 offset p_offset
    ), recent as (
      select b.*, left(i.raw_text, 500) as excerpt
      from (select * from batch
        order by
          case when requested_sort = 'fetched_desc' then seen_at end desc,
          case when requested_sort = 'fetched_desc' then id end desc,
          case when requested_sort = 'fetched_asc' then seen_at end asc,
          case when requested_sort = 'fetched_asc' then id end asc
        limit p_limit) b
      join private.ingest_items i on i.id = b.id
    ), city_counts as (
      select city, count(*) as count from visible group by city
    ), flag_counts as (
      select flag, count(distinct city_rows.id) as count
      from city_rows cross join lateral unnest(flags) as issue(flag)
      group by flag
    )
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg(to_jsonb(r) order by
        case when requested_sort = 'fetched_desc' then r.seen_at end desc,
        case when requested_sort = 'fetched_desc' then r.id end desc,
        case when requested_sort = 'fetched_asc' then r.seen_at end asc,
        case when requested_sort = 'fetched_asc' then r.id end asc), '[]') from recent r),
      'next_cursor', case when (select count(*) from batch) > p_limit then p_offset + p_limit end,
      'filtered_total', case when p_offset = 0 then (select count(*) from filtered) end,
      'available_cities', case when p_offset = 0 then (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc) else '[]'::jsonb end,
      'available_flags', case when p_offset = 0 then (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f) else '[]'::jsonb end
    )
  );
end
$$;

create or replace function public.curator_tab_counts(p_show_test boolean default false, p_city text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  return jsonb_build_object(
    'incomplete', (select count(*) from private.curation_incomplete
      where (p_show_test or not is_test) and (p_city is null or city = p_city)),
    'reports', (select count(*) from private.listing_reports r
      join private.listings l on l.id = r.listing_id
      join private.localities loc on loc.id = l.locality_id
      join private.cities c on c.id = loc.city_id
      left join auth.users u on u.id = r.reporter_id
      where r.state = 'pending' and (p_city is null or c.slug = p_city)
        and (p_show_test or not (l.is_test or l.is_demo or coalesce(u.email ilike '%@example.invalid', false)))),
    -- Submission badges count all pending posts, independent of the client-side filters.
    'room_posts', (select count(*) from private.listings where source_kind = 'tenant' and state = 'pending_review'),
    'buddy_posts', (select count(*) from private.search_buddies
      where owner_id is not null and not is_demo and state = 'pending_review'),
    'testimonials', (select count(*) from private.testimonials)
  );
end
$$;

alter function public.list_curation_v2(jsonb) owner to postgres;
alter function public.curator_incomplete_ingest(boolean, text, text, text, integer, integer) owner to postgres;
alter function public.curator_tab_counts(boolean, text) owner to postgres;
revoke all on function public.list_curation_v2(jsonb),
  public.curator_incomplete_ingest(boolean, text, text, text, integer, integer),
  public.curator_tab_counts(boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.list_curation_v2(jsonb),
  public.curator_incomplete_ingest(boolean, text, text, text, integer, integer),
  public.curator_tab_counts(boolean, text) to authenticated;

notify pgrst, 'reload schema';
commit;
