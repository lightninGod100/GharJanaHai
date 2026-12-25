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
  page_size := coalesce((p_query->>'limit')::int, 30);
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
        source.platform, case when source.platform = 'channel' then 'Channel'
          else regexp_replace(s.label, 'whatsapp', 'Channel', 'gi') end as source_label,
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
        and (requested_city is null or city = requested_city)
    ), window_rows as (
      select * from filtered
      where cursor_at is null
        or (requested_sort = 'fetched_desc' and (fetched_at, id) < (cursor_at, cursor_id))
        or (requested_sort = 'fetched_asc' and (fetched_at, id) > (cursor_at, cursor_id))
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
      'counts', (select jsonb_build_object(
        'pending', count(*) filter (where state = 'pending' and not is_expired),
        'needs_changes', count(*) filter (where state = 'needs_changes' and not is_expired),
        'approved', count(*) filter (where state = 'approved'),
        'dismissed', count(*) filter (where state = 'dismissed'),
        'expired', count(*) filter (where is_expired),
        'filtered_total', (select count(*) from filtered)
      ) from visible where requested_city is null or city = requested_city),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f),
      'available_platforms', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc),
      'available_cities', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc)
    )
  );
end
$$;

drop function if exists public.curator_incomplete_ingest(boolean, text, text);

create or replace function public.curator_incomplete_ingest(
  p_include_test boolean, p_city text, p_flag text default null, p_sort text default 'fetched_desc'
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  requested_sort text := coalesce(nullif(p_sort, ''), 'fetched_desc');
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  if requested_sort not in ('fetched_desc', 'fetched_asc') then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  return (
    with visible as (
      select i.id, s.label as source, i.canonical_url, i.flags, i.seen_at, left(i.raw_text, 500) as excerpt,
        test_data.is_test, c.slug as city
      from private.ingest_items i
      join private.ingest_sources s on s.id = i.source_id
      join private.cities c on c.id = s.city_id
      cross join lateral (
        select coalesce(i.canonical_url ~* 'example\.invalid', false)
          or coalesce((i.extraction->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
      ) test_data
      where i.stage in ('extracted', 'failed') and i.share_request_id is null and i.purge_after > now()
        and not (i.stage = 'extracted' and i.flags @> array['low_detail_no_rent']
          and i.seen_at <= now() - interval '7 days')
        and (p_include_test or not test_data.is_test)
    ), city_rows as (
      select * from visible where p_city is null or city = p_city
    ), filtered as (
      select * from city_rows where nullif(p_flag, '') is null or p_flag = any(flags)
    ), recent as (
      select * from filtered
      order by
        case when requested_sort = 'fetched_desc' then seen_at end desc,
        case when requested_sort = 'fetched_desc' then id end desc,
        case when requested_sort = 'fetched_asc' then seen_at end asc,
        case when requested_sort = 'fetched_asc' then id end asc
      limit 100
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
      'filtered_total', (select count(*) from filtered),
      'available_cities', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f)
    )
  );
end
$$;

create or replace function public.curator_incomplete_ingest(p_include_test boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.curator_incomplete_ingest(p_include_test, null)->'items';
$$;

drop function if exists public.dev_listing_report_queue(boolean, text);

create or replace function public.dev_listing_report_queue(p_include_test boolean, p_city text, p_sort text default 'fetched_desc')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  requested_sort text := coalesce(nullif(p_sort, ''), 'fetched_desc');
begin
  if not public.is_dev_user() then raise exception using errcode = '42501', message = 'Dev access required'; end if;
  if requested_sort not in ('fetched_desc', 'fetched_asc') then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  return (
    with visible as (
      select report.id, report.listing_id, report.kind, report.reason, listing.title, report.created_at,
        test_data.is_test, c.slug as city,
        listing.state = 'published' and coalesce(listing.expires_at > now(), false) as listing_available
      from private.listing_reports report
      join private.listings listing on listing.id = report.listing_id
      join private.localities loc on loc.id = listing.locality_id
      join private.cities c on c.id = loc.city_id
      left join auth.users reporter on reporter.id = report.reporter_id
      cross join lateral (
        select listing.is_test or listing.is_demo
          or coalesce(reporter.email ilike '%@example.invalid', false) as is_test
      ) test_data
      where report.state = 'pending' and (listing.is_test or private.is_curator(auth.uid()))
        and (p_include_test or not test_data.is_test)
    ), filtered as (
      select * from visible where p_city is null or city = p_city
    ), city_counts as (
      select city, count(*) as count from visible group by city
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(to_jsonb(r) order by
        case when requested_sort = 'fetched_desc' then r.created_at end desc,
        case when requested_sort = 'fetched_desc' then r.id end desc,
        case when requested_sort = 'fetched_asc' then r.created_at end asc,
        case when requested_sort = 'fetched_asc' then r.id end asc), '[]'),
      'filtered_total', count(*),
      'available_cities', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc)
    ) from filtered r
  );
end
$$;

create or replace function public.dev_listing_report_queue(p_include_test boolean default false)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.dev_listing_report_queue(p_include_test, null)->'items';
$$;

alter function public.list_curation_v2(jsonb) owner to postgres;
alter function public.curator_incomplete_ingest(boolean) owner to postgres;
alter function public.curator_incomplete_ingest(boolean, text, text, text) owner to postgres;
alter function public.dev_listing_report_queue(boolean) owner to postgres;
alter function public.dev_listing_report_queue(boolean, text, text) owner to postgres;

revoke all on function public.list_curation_v2(jsonb),
  public.curator_incomplete_ingest(boolean),
  public.curator_incomplete_ingest(boolean, text, text, text),
  public.dev_listing_report_queue(boolean),
  public.dev_listing_report_queue(boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.list_curation_v2(jsonb),
  public.curator_incomplete_ingest(boolean),
  public.curator_incomplete_ingest(boolean, text, text, text),
  public.dev_listing_report_queue(boolean),
  public.dev_listing_report_queue(boolean, text, text) to authenticated;

commit;
