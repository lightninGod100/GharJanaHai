-- Give expired curator submissions their own queue while retaining their review state.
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
  if requested_status not in ('pending', 'needs_changes', 'approved', 'expired', 'all')
     or requested_platform not in ('nobroker', 'magicbricks', 'nextflat', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
     or page_size not between 1 and 50
     or (cursor_at is null) <> (cursor_id is null) then
    raise exception using errcode='22023', message='Invalid curation filters';
  end if;
  search_pattern := '%' || replace(replace(replace(search_text, '!', '!!'), '%', '!%'), '_', '!_') || '%';

  return (
    with visible as (
      select sr.id, sr.state, sr.input_kind, issues.flags, sr.preview, sr.listing_id, sr.created_at,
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
        and sr.state in ('pending', 'needs_changes', 'approved')
        and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
    ), status_rows as (
      select * from visible
      where case requested_status
        when 'pending' then state = 'pending' and not is_expired
        when 'needs_changes' then state = 'needs_changes' and not is_expired
        when 'approved' then state = 'approved'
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
        'expired', count(*) filter (where is_expired),
        'filtered_total', (select count(*) from filtered)
      ) from visible),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f),
      'available_platforms', (select coalesce(jsonb_agg(to_jsonb(pc) order by pc.count desc, pc.platform), '[]') from platform_counts pc)
    )
  );
end
$$;
