-- Bound the ingest window before looking up Chrome captures and listing photos.
create index if not exists chrome_push_inbox_source_external_idx
  on private.chrome_push_inbox (source_handle, external_id);
create index if not exists ingest_items_published_seen_at_idx
  on private.ingest_items (seen_at desc) where stage = 'published';
create index if not exists room_photos_listing_id_idx
  on private.room_photos (listing_id);

create or replace function private.chrome_push_published_photo_inputs(p_seen_since timestamptz)
returns table (listing_id uuid, platform text, photos jsonb, seen_at timestamptz, first_seen_at timestamptz)
language sql stable set search_path = '' as $$
  with recent_items as materialized (
    select i.id, i.share_request_id, i.source_id, i.external_id, i.seen_at
    from private.ingest_items i
    where i.stage = 'published' and i.seen_at >= p_seen_since
  )
  select l.id, capture.platform, capture.photos, i.seen_at, l.first_seen_at
  from recent_items i
  join private.ingest_sources s on s.id = i.source_id
  join lateral (
    select r.listing_id
    from private.share_requests r
    where r.id = i.share_request_id or r.ingest_item_id = i.id
    order by (r.id = i.share_request_id) desc nulls last
    limit 1
  ) request on true
  join private.listings l on l.id = request.listing_id
  join lateral (
    select ib.platform, ib.photos
    from private.chrome_push_inbox ib
    where ib.source_handle = s.handle and ib.external_id = i.external_id
      and case when jsonb_typeof(ib.photos) = 'array' then jsonb_array_length(ib.photos) > 0 else false end
      and not private.synthetic_capture(ib.source_handle, ib.platform, ib.canonical_url, ib.raw_text)
    limit 1
  ) capture on true
  where l.state = 'published' and l.is_test = false
$$;

revoke all on function private.chrome_push_published_photo_inputs(timestamptz)
  from public, anon, authenticated, service_role;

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
    from private.chrome_push_published_photo_inputs(now() - interval '72 hours') i
    left join lateral (
      select true as found
      from private.room_photos rp where rp.listing_id = i.listing_id
      limit 1
    ) photo on true
    where photo.found is null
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
        'published_with_attached_photos', count(*) filter (where photo.found),
        'listings_missing_photos', count(*) filter (where photo.found is null)
      )
      from (
        select distinct i.listing_id
        from private.chrome_push_published_photo_inputs(now() - interval '24 hours') i
        where i.first_seen_at >= now() - interval '24 hours'
      ) listings
      left join lateral (
        select true as found
        from private.room_photos rp where rp.listing_id = listings.listing_id and rp.state = 'attached'
        limit 1
      ) photo on true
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
