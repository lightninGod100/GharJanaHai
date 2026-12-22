create index ingest_runs_recent on private.ingest_runs (started_at desc, id desc);
create index ingest_items_run on private.ingest_items (run_id) where run_id is not null;

create function public.dev_recent_ingest_runs(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  return (
    with recent as materialized (
      select r.id, r.started_at, r.finished_at, r.status, r.http_status,
        r.fetched, r.new_items, r.dup_items, r.skipped_items,
        private.curation_platform(null, s.kind, s.handle) as source, s.handle, s.label
      from private.ingest_runs r
      join private.ingest_sources s on s.id = r.source_id
      where s.kind <> 'chrome_push'
        and not private.synthetic_capture(s.handle, s.kind, null, null)
        and s.handle !~* '(^|[ _.:/-])synthetic($|[ _.:/-])'
      order by r.started_at desc, r.id desc
      limit greatest(1, least(50, coalesce(p_limit, 30)))
    ), outcomes as (
      select r.id, case
        when listing.state = 'published' or request.state in ('approved', 'revoked') or item.stage = 'published'
          then 'published'
        when request.state = 'dismissed' then 'wasted'
        when request.state in ('pending', 'needs_changes') then
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
            < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed')
          or (item.stage = 'extracted' and r.finished_at is not null)
          or (item.stage in ('queued', 'withdrawn') and
            greatest(item.seen_at, coalesce(item.posted_at + interval '30 days', item.seen_at + interval '23 days')) <= now())
          then 'wasted'
      end as outcome
      from recent r
      join private.ingest_items item on item.run_id = r.id
      left join lateral (
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where sr.id = item.share_request_id or sr.ingest_item_id = item.id
        order by (sr.id = item.share_request_id) desc nulls last
        limit 1
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
    ), totals as (
      select id, count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued,
        count(*) filter (where outcome = 'wasted') as wasted
      from outcomes group by id
    )
    select jsonb_build_object('fetched_at', now(), 'runs', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'started_at', r.started_at, 'finished_at', r.finished_at,
      'duration_ms', round(extract(epoch from r.finished_at - r.started_at) * 1000),
      'source', r.source, 'handle', r.handle, 'label', r.label, 'status', r.status,
      'error', case when r.status in ('failed', 'blocked') then
        case when r.http_status between 400 and 599 then 'HTTP ' || r.http_status
          when r.status = 'blocked' then 'Source blocked' else 'Poll failed' end
      end,
      'fetched_items', r.fetched, 'new_items', r.new_items, 'dup_items', r.dup_items, 'skipped_items', r.skipped_items,
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'wasted', coalesce(t.wasted, 0)
    ) order by r.started_at desc, r.id desc), '[]'::jsonb))
    from recent r left join totals t on t.id = r.id
  );
end
$$;

revoke all on function public.dev_recent_ingest_runs(integer) from public, anon, authenticated, service_role;
grant execute on function public.dev_recent_ingest_runs(integer) to authenticated;
