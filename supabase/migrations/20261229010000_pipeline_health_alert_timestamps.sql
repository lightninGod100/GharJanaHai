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
        'published_with_attached_photos', count(*) filter (where photo.has_attached_photo),
        'listings_missing_photos', count(*) filter (where not coalesce(photo.has_attached_photo, false)),
        'latest_missing_at', max(listings.seen_at) filter (where not coalesce(photo.has_attached_photo, false))
      )
      from (
        select i.listing_id, max(i.seen_at) as seen_at
        from private.chrome_push_published_photo_inputs(now() - interval '24 hours') i
        where i.first_seen_at >= now() - interval '24 hours'
        group by i.listing_id
      ) listings
      left join lateral (
        select true as has_attached_photo
        from private.room_photos rp where rp.listing_id = listings.listing_id and rp.state = 'attached'
        limit 1
      ) photo on true
    ),
    'paused_sources', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'handle', s.handle, 'kind', s.kind, 'label', s.label,
        'paused_reason', s.paused_reason, 'consecutive_failures', s.consecutive_failures,
        'last_run_at', s.last_run_at
      ) order by s.last_run_at desc nulls last, s.handle), '[]'::jsonb)
      from private.ingest_sources s
      where s.enabled and s.paused_reason is not null
    ),
    'extraction_failures_24h', (
      select jsonb_build_object(
        'total_failed', count(*),
        'extraction_unusable', count(*) filter (where 'extraction_unusable' = any(i.flags)),
        'openai_retry_failed', count(*) filter (
          where i.usage @> '{"openai_retry_attempted": true, "openai_retry_succeeded": false}'::jsonb
        ),
        'latest_failed_at', max(i.seen_at)
      )
      from private.ingest_items i
      where i.stage = 'failed' and i.seen_at >= now() - interval '24 hours'
    )
  );
end
$$;

revoke all on function public.dev_pipeline_health() from public, anon, authenticated, service_role;
grant execute on function public.dev_pipeline_health() to authenticated;
