create function private.curation_platform(p_url text, p_kind text, p_handle text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'wa_export' or p_handle ~ '^wa_channel($|_)' then 'channel'
    when host ~* '(^|\.)nobroker\.in$' then 'nobroker'
    when host ~* '(^|\.)magicbricks\.com$' then 'magicbricks'
    when host ~* '(^|\.)nextflat\.in$' then 'nextflat'
    when host ~* '(^|\.)(t\.me|telegram\.me|telegram\.org)$' then 'telegram'
    when host ~* '(^|\.)(reddit\.com|redd\.it)$' then 'reddit'
    when host ~* '(^|\.)(facebook\.com|fb\.com|fb\.watch)$' then 'facebook'
    when host ~* '(^|\.)(whatsapp\.com|wa\.me)$' then 'channel'
    when host ~* '(^|\.)flatmate\.in$' then 'flatmate'
    when p_kind = 'tg_channel' then 'telegram'
    when p_kind = 'reddit_api' then 'reddit'
    when p_kind = 'chrome_push' and p_handle ~ '^fb_' then 'facebook'
    else coalesce(substring(p_handle from '^(nobroker|magicbricks|nextflat|telegram|reddit|facebook|flatmate)(?:$|[_:-])'), 'direct')
  end
  from (select substring(p_url from '(?i)^https?://([^/:?#@]+)(?:[/:?#]|$)') as host) source
$$;

revoke all on function private.curation_platform(text, text, text) from public, anon, authenticated, service_role;

create function public.list_curation_v2(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  requested_status text := coalesce(nullif(p_query->>'status', ''), 'pending');
  requested_platform text := nullif(p_query->>'platform', '');
  requested_flag text := nullif(p_query->>'flag', '');
  search_text text := nullif(btrim(p_query->>'q'), '');
  search_pattern text;
  page_size int;
  cursor_at timestamptz;
  cursor_id uuid;
begin
  if not private.is_curator(actor) then raise exception using errcode='42501', message='Curator access required'; end if;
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
        loc.name as locality_name, loc.id as locality_id, urls.canonical_url,
        coalesce(i.posted_at, (sr.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata') as posted_at
      from private.share_requests sr
      left join private.ingest_items i on i.id = sr.ingest_item_id
      left join private.ingest_sources s on s.id = i.source_id
      left join private.localities loc on loc.id = (sr.preview->>'locality_id')::uuid
      cross join lateral (select coalesce(i.canonical_url, sr.preview->>'source_url') as canonical_url) urls
      cross join lateral (select private.curation_platform(urls.canonical_url, s.kind, s.handle) as platform) source
      where sr.state in ('pending', 'needs_changes', 'approved')
        and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
    ), status_rows as (
      select * from visible where requested_status = 'all' or state = requested_status
    ), filtered as (
      select * from status_rows
      where (requested_platform is null or platform = requested_platform)
        and (requested_flag is null or requested_flag = any(flags))
        and (search_pattern is null
          or preview->>'title' ilike search_pattern escape '!'
          or locality_name ilike search_pattern escape '!'
          or canonical_url ilike search_pattern escape '!'
          or preview->>'source_url' ilike search_pattern escape '!')
    ), window_rows as (
      select * from filtered
      where cursor_at is null or (created_at, id) < (cursor_at, cursor_id)
      order by created_at desc, id desc
      limit page_size + 1
    ), page as (
      select * from window_rows order by created_at desc, id desc limit page_size
    ), flag_counts as (
      select flag, count(distinct status_rows.id) as count
      from status_rows cross join lateral unnest(flags) as issue(flag)
      group by flag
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
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f)
    )
  );
end
$$;

create function public.get_curation_detail(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
begin
  if not private.is_curator(actor) then raise exception using errcode='42501', message='Curator access required'; end if;
  return (
    select jsonb_build_object(
      'id', sr.id,
      'raw_text', case when i.purge_after > now() then coalesce(i.raw_text, inbox.raw_text) end,
      'canonical_url', urls.canonical_url,
      'source_label', case when source.platform = 'channel' then 'Channel'
        else regexp_replace(s.label, 'whatsapp', 'Channel', 'gi') end,
      'platform', source.platform,
      'posted_at', coalesce(i.posted_at, (sr.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata'),
      'created_at', sr.created_at,
      'reviewer_contact', case when sr.assigned_to = actor then sr.reviewer_contact end
    )
    from private.share_requests sr
    left join private.ingest_items i on i.id = sr.ingest_item_id
    left join private.ingest_sources s on s.id = i.source_id
    left join private.chrome_push_inbox inbox on inbox.source_handle = s.handle and inbox.external_id = i.external_id
      and inbox.created_at > now() - interval '30 days' and i.purge_after > now()
    cross join lateral (select coalesce(i.canonical_url, sr.preview->>'source_url') as canonical_url) urls
    cross join lateral (select private.curation_platform(urls.canonical_url, s.kind, s.handle) as platform) source
    where sr.id = p_request_id and sr.state in ('pending', 'needs_changes', 'approved')
      and (sr.state <> 'approved' or sr.ingest_item_id is null or sr.reviewed_by is not null)
  );
end
$$;

revoke all on function public.list_curation_v2(jsonb), public.get_curation_detail(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_curation_v2(jsonb), public.get_curation_detail(uuid) to authenticated;
