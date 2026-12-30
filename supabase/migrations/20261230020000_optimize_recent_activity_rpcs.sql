-- chrome_push_inbox_batch already covers all non-null batch IDs. Store just
-- eligible IDs here so the read path can skip fetching and detoasting raw_text.
create index if not exists chrome_push_inbox_recent_activity
  on private.chrome_push_inbox (batch_id)
  where batch_id is not null
    and not private.synthetic_capture(source_handle, platform, canonical_url, raw_text);

CREATE OR REPLACE FUNCTION public.dev_recent_push_batches(p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  return (
    with recent as materialized (
      select * from private.chrome_push_batches
      where not is_synthetic and not private.synthetic_capture(source_handle, platform, null, null)
      order by pushed_at desc, id desc
      limit greatest(1, least(50, coalesce(p_limit, 25)))
    ), outcomes as (
      select inbox.batch_id, inbox.state, listing.id as listing_id, case
        when listing.state = 'published' or request.state in ('approved', 'revoked') or item.stage = 'published'
          then 'published'
        when inbox.state = 'failed' or item.stage = 'failed' then 'failed'
        when inbox.state <> 'done' then null
        when request.state = 'dismissed' then 'wasted'
        when request.state = 'held' then case when item.seen_at > now() - interval '7 days' then 'held' else 'wasted' end
        when request.state in ('pending', 'needs_changes') then
          -- Match the age cutoff in the curator queue.
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
              < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'extracted')
          or (item.stage in ('queued', 'withdrawn') and
            greatest(item.seen_at, coalesce(item.posted_at + interval '30 days', item.seen_at + interval '23 days')) <= now())
          then 'wasted'
      end as outcome
      from recent
      -- Keep each lookup parameterized by the limited recent set.
      join lateral (
        select batch_id, source_handle, external_id, state
        from private.chrome_push_inbox
        where batch_id = recent.id and batch_id is not null
          and not private.synthetic_capture(source_handle, platform, canonical_url, raw_text)
        offset 0
      ) inbox on true
      -- Same disjoint (kind, handle) allowlist as public.ingest_chrome_source.
      left join private.ingest_sources src on src.handle = inbox.source_handle and (
        (src.kind = 'chrome_push' and src.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
              'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr',
              'reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
              'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr'))
        or (src.kind = 'wa_export' and src.handle in ('wa_channel_pune', 'wa_channel_bengaluru', 'wa_channel_hyderabad',
              'wa_channel_mumbai', 'wa_channel_chennai', 'wa_channel_delhi_ncr'))
        or (src.kind = 'reddit_api' and src.handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
      )
      left join lateral (
        select id, share_request_id, stage, seen_at, posted_at
        from private.ingest_items
        where source_id = src.id and external_id = inbox.external_id
        limit 1
      ) item on true
      -- The explicit FK is ON DELETE SET NULL. Each branch has a unique
      -- index and only the applicable branch runs for a given item.
      left join lateral (
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where item.share_request_id is not null and sr.id = item.share_request_id
        union all
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where item.share_request_id is null and sr.ingest_item_id = item.id
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
    ), totals as (
      select batch_id, count(*) filter (where state in ('pending', 'processing')) as pending,
        count(*) filter (where state = 'done') as done, count(*) filter (where outcome = 'failed') as failed,
        count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued, count(*) filter (where outcome = 'held') as held, count(*) filter (where outcome = 'wasted') as wasted
      from outcomes group by batch_id
    ), attached as (
      select published.batch_id, count(*) as photos_attached
      from (select distinct batch_id, listing_id from outcomes where outcome = 'published') published
      join private.room_photos photo on photo.listing_id = published.listing_id and photo.state = 'attached'
      group by published.batch_id
    )
    select jsonb_build_object('fetched_at', now(), 'batches', coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'pushed_at', b.pushed_at, 'platform', b.platform, 'source_handle', b.source_handle,
      'received', b.received, 'enqueued', b.enqueued, 'duplicates', b.duplicates, 'rejected', b.rejected,
      'with_links', b.with_links, 'with_photos', b.with_photos, 'photos_attached', coalesce(a.photos_attached, 0), 'sort', b.sort, 'backfilled', b.backfilled,
      'pending', coalesce(t.pending, 0), 'done', coalesce(t.done, 0), 'failed', coalesce(t.failed, 0),
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'held', coalesce(t.held, 0), 'wasted', coalesce(t.wasted, 0)
    ) order by b.pushed_at desc, b.id desc), '[]'::jsonb))
    from recent b
    left join totals t on t.batch_id = b.id
    left join attached a on a.batch_id = b.id
  );
end
$function$;
revoke all on function public.dev_recent_push_batches(integer) from public, anon;
grant execute on function public.dev_recent_push_batches(integer) to authenticated;

CREATE OR REPLACE FUNCTION public.dev_recent_ingest_runs(p_limit integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        when item.stage = 'failed' then 'failed'
        when request.state = 'dismissed' then 'wasted'
        when request.state in ('pending', 'needs_changes') then
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
            < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent')
          or (item.stage = 'extracted' and r.finished_at is not null)
          or (item.stage in ('queued', 'withdrawn') and
            greatest(item.seen_at, coalesce(item.posted_at + interval '30 days', item.seen_at + interval '23 days')) <= now())
          then 'wasted'
      end as outcome
      from recent r
      -- Avoid hashing the entire item history for a small page of runs.
      join lateral (
        select id, share_request_id, stage, seen_at, posted_at
        from private.ingest_items where run_id = r.id
        offset 0
      ) item on true
      -- The explicit FK is ON DELETE SET NULL. Each branch has a unique
      -- index and only the applicable branch runs for a given item.
      left join lateral (
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where item.share_request_id is not null and sr.id = item.share_request_id
        union all
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where item.share_request_id is null and sr.ingest_item_id = item.id
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
    ), totals as (
      select id, count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued,
        count(*) filter (where outcome = 'wasted') as wasted,
        count(*) filter (where outcome = 'failed') as failed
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
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'wasted', coalesce(t.wasted, 0), 'failed', coalesce(t.failed, 0)
    ) order by r.started_at desc, r.id desc), '[]'::jsonb))
    from recent r left join totals t on t.id = r.id
  );
end
$function$;
revoke all on function public.dev_recent_ingest_runs(integer) from public, anon;
grant execute on function public.dev_recent_ingest_runs(integer) to authenticated;

notify pgrst, 'reload schema';
