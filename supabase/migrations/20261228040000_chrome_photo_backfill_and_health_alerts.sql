-- Share the Chrome capture lineage between backfill and pipeline health.
create or replace view private.chrome_push_published_photo_inputs as
select l.id as listing_id, ib.platform, ib.photos, i.seen_at, l.first_seen_at
from private.chrome_push_inbox ib
join private.ingest_items i
  on i.source_id = public.ingest_chrome_source(ib.source_handle) and i.external_id = ib.external_id
join lateral (
  select r.listing_id
  from private.share_requests r
  where r.id = i.share_request_id or r.ingest_item_id = i.id
  order by (r.id = i.share_request_id) desc nulls last
  limit 1
) request on true
join private.listings l on l.id = request.listing_id
where l.state = 'published' and l.is_test = false
  and case when jsonb_typeof(ib.photos) = 'array' then jsonb_array_length(ib.photos) > 0 else false end
  and not private.synthetic_capture(ib.source_handle, ib.platform, ib.canonical_url, ib.raw_text);

revoke all on private.chrome_push_published_photo_inputs from public, anon, authenticated, service_role;

create or replace function public.ingest_chrome_photo_backfill_candidates(
  p_limit integer default 20,
  p_after timestamptz default null,
  p_after_listing_id uuid default null
)
returns table (listing_id uuid, platform text, photos jsonb, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select candidate.listing_id, candidate.platform, candidate.photos, candidate.seen_at
  from (
    select distinct on (i.listing_id) i.listing_id, i.platform, i.photos, i.seen_at
    from private.chrome_push_published_photo_inputs i
    where i.seen_at >= now() - interval '72 hours'
      and not exists (select 1 from private.room_photos rp where rp.listing_id = i.listing_id)
    order by i.listing_id, i.seen_at desc, i.platform, i.photos
  ) candidate
  where p_after is null or candidate.seen_at < p_after or (
    candidate.seen_at = p_after and candidate.listing_id < p_after_listing_id
  )
  order by candidate.seen_at desc, candidate.listing_id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 40)
$$;

revoke all on function public.ingest_chrome_photo_backfill_candidates(integer, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ingest_chrome_photo_backfill_candidates(integer, timestamptz, uuid)
  to service_role;

create or replace function public.dev_pipeline_health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  return jsonb_build_object(
    'photo_health_24h', (
      select jsonb_build_object(
        'published_with_incoming_photos', count(*),
        'published_with_attached_photos', count(*) filter (where has_attached_photo),
        'listings_missing_photos', count(*) filter (where not has_attached_photo)
      )
      from (
        select distinct i.listing_id, exists (
          select 1 from private.room_photos rp where rp.listing_id = i.listing_id and rp.state = 'attached'
        ) as has_attached_photo
        from private.chrome_push_published_photo_inputs i
        where i.first_seen_at >= now() - interval '24 hours'
      ) listings
    ),
    'paused_sources', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'handle', s.handle, 'kind', s.kind, 'label', s.label,
        'paused_reason', s.paused_reason, 'consecutive_failures', s.consecutive_failures
      ) order by s.handle), '[]'::jsonb)
      from private.ingest_sources s
      where s.enabled and s.paused_reason is not null
    ),
    'extraction_failures_24h', (
      select jsonb_build_object(
        'total_failed', count(*),
        'extraction_unusable', count(*) filter (where 'extraction_unusable' = any(i.flags)),
        'openai_retry_failed', count(*) filter (
          where i.usage @> '{"openai_retry_attempted": true, "openai_retry_succeeded": false}'::jsonb
        )
      )
      from private.ingest_items i
      where i.stage = 'failed' and i.seen_at >= now() - interval '24 hours'
    )
  );
end
$$;

revoke all on function public.dev_pipeline_health() from public, anon, authenticated, service_role;
grant execute on function public.dev_pipeline_health() to authenticated;

create or replace function public.dev_recent_push_batches(p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
      join private.chrome_push_inbox inbox on inbox.batch_id = recent.id
      left join private.ingest_items item
        on item.source_id = public.ingest_chrome_source(inbox.source_handle) and item.external_id = inbox.external_id
      left join lateral (
        select r.state, r.preview, r.listing_id
        from private.share_requests r
        where r.id = item.share_request_id or r.ingest_item_id = item.id
        order by (r.id = item.share_request_id) desc nulls last
        limit 1
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
      where not private.synthetic_capture(inbox.source_handle, inbox.platform, inbox.canonical_url, inbox.raw_text)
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
$$;
