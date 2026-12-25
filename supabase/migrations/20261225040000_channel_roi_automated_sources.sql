-- Group automated ingest items by configured source and retain social capture identities.
create or replace function private.refresh_channel_roi()
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  refreshed_at timestamptz := now();
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gharjanahai-refresh-channel-roi', 0)) then return; end if;

  with contact_facts as materialized (
    select cp.listing_id, coalesce(bool_or(cp.source_url ~* 'example[.]invalid'), false) as synthetic
    from private.contact_paths cp group by cp.listing_id
  ), listing_facts as materialized (
    select l.id, l.state, l.expires_at
    from private.listings l
    join private.localities locality on locality.id = l.locality_id
    left join contact_facts contact on contact.listing_id = l.id
    left join lateral (
      select i.canonical_url
      from private.share_requests request
      join lateral (
        select candidate.source_id, candidate.canonical_url, candidate.id
        from private.ingest_items candidate
        where candidate.id = request.ingest_item_id or candidate.share_request_id = request.id
        order by (candidate.id is not distinct from request.ingest_item_id) desc, candidate.id limit 1
      ) i on true
      join private.ingest_sources s on s.id = i.source_id
      where request.listing_id = l.id
      order by request.reviewed_at desc nulls last, request.id, i.id limit 1
    ) origin on true
    where l.state <> 'draft' and not l.is_test and not l.is_demo
      and l.title not ilike '%[test]%' and l.first_seen_at <= refreshed_at
      and not coalesce(contact.synthetic, false) and coalesce(origin.canonical_url, '') not ilike '%example.invalid%'
  ), capture_facts as materialized (
    select inbox.source_handle, inbox.external_id, inbox.canonical_url, inbox.channel_key, inbox.state,
      coalesce(inbox.seen_at, inbox.created_at) as captured_at, inbox.platform, source.id as source_id, source.kind as source_kind,
      coalesce(city.slug, case
        when inbox.source_handle in ('fb_chrome_bengaluru', 'wa_channel_bengaluru', 'reddit_chrome_bengaluru') then 'bengaluru'
        when inbox.source_handle in ('fb_chrome_hyderabad', 'wa_channel_hyderabad', 'reddit_chrome_hyderabad') then 'hyderabad'
        when inbox.source_handle in ('fb_chrome_mumbai', 'wa_channel_mumbai', 'reddit_chrome_mumbai') then 'mumbai'
        when inbox.source_handle in ('fb_chrome_chennai', 'wa_channel_chennai', 'reddit_chrome_chennai') then 'chennai'
        when inbox.source_handle in ('fb_chrome_delhi_ncr', 'wa_channel_delhi_ncr', 'reddit_chrome_delhi_ncr') then 'delhi_ncr'
        else 'pune' end) as city,
      jsonb_typeof(inbox.photos) = 'array' as photo_eligible,
      jsonb_typeof(inbox.photos) = 'array' and inbox.photos <> '[]'::jsonb as with_photos
    from private.chrome_push_inbox inbox
    left join private.ingest_sources source on source.handle = inbox.source_handle and source.kind = case inbox.platform
      when 'facebook' then 'chrome_push'
      when 'reddit' then case when inbox.source_handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')
        then 'chrome_push' else 'reddit_api' end
      when 'wa_channel' then 'wa_export'
    end
    left join private.cities city on city.id = source.city_id
    where inbox.platform in ('facebook', 'reddit', 'wa_channel')
      and inbox.state in ('failed', 'pending', 'processing')
      and inbox.created_at <= refreshed_at
      and coalesce(inbox.seen_at, inbox.created_at) <= refreshed_at
      and coalesce(inbox.canonical_url, '') not ilike '%example.invalid%'
      and inbox.raw_text not ilike '%[test]%' and inbox.raw_text not ilike '%example.invalid%'
  ), ingest_facts as (
    select i.seen_at as captured_at, i.stage, city.slug as city, platform.key as platform,
      case when platform.key in ('facebook', 'reddit', 'wa_channel') then
        coalesce(private.capture_channel_key(platform.key, i.canonical_url), capture.channel_key,
          private.capture_channel_key(platform.key, capture.canonical_url),
          case when s.kind = 'reddit_api' then lower(s.handle) end)
        else lower(s.handle)
      end as channel_key,
      case when platform.key not in ('facebook', 'reddit', 'wa_channel') then s.label end as source_label,
      not (private.usable_post_url(i.canonical_url) or private.usable_post_url(capture.canonical_url)) as linkless,
      -- Ingest items do not store capture photo arrays. Measure coverage where the inbox still has that telemetry.
      coalesce(capture.photo_eligible, false) as photo_eligible,
      coalesce(capture.with_photos, false) as with_photos,
      capture.state as capture_state, request.state as review_state, request.reason as review_reason, request.listing_id,
      coalesce(published.state = 'published' and published.expires_at > refreshed_at, false) as live_now,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
    cross join lateral (select private.curation_platform(i.canonical_url, s.kind, s.handle) as key) resolved
    cross join lateral (select case
      when s.kind = 'chrome_push' and resolved.key = 'facebook' then 'facebook'
      when s.kind = 'tg_channel' then 'telegram'
      when s.kind = 'reddit_api'
        or (s.kind = 'chrome_push' and s.handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')) then 'reddit'
      when s.kind = 'wa_export' and (s.handle ~ '^wa_channel($|_)'
        or private.capture_channel_key('wa_channel', i.canonical_url) is not null) then 'wa_channel'
      when resolved.key in ('telegram', 'nobroker', 'magicbricks', 'nextflat', 'rentmeup') then resolved.key
    end as key) platform
    left join lateral (
      select c.channel_key, c.canonical_url, c.state, jsonb_typeof(c.photos) = 'array' as photo_eligible,
        jsonb_typeof(c.photos) = 'array' and c.photos <> '[]'::jsonb as with_photos
      from private.chrome_push_inbox c
      where c.source_handle = s.handle and c.platform = platform.key
        and (c.external_id = i.external_id or (c.platform = 'facebook' and c.canonical_url = i.canonical_url))
        and c.created_at <= refreshed_at
        and coalesce(c.canonical_url, '') not ilike '%example.invalid%'
        and c.raw_text not ilike '%[test]%' and c.raw_text not ilike '%example.invalid%'
      order by (c.external_id = i.external_id) desc, c.created_at, c.id limit 1
    ) capture on true
    left join lateral (
      select r.state, r.reason, r.listing_id, r.flags, r.preview
      from private.share_requests r
      where r.id = i.share_request_id or r.ingest_item_id = i.id
      order by (r.id is not distinct from i.share_request_id) desc limit 1
    ) request on true
    left join listing_facts published on published.id = request.listing_id
    where platform.key is not null
      and (request.listing_id is null or published.id is not null)
      and i.seen_at <= refreshed_at
      and coalesce(i.canonical_url, '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%example.invalid%'
  ), ingest_outcomes as (
    -- Keep this outcome CASE in sync with the curation analytics rollup.
    select *, coalesce(listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published', false) as explore,
      case
      when listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published' then null
      when stage = 'failed' or capture_state = 'failed' then 'failed'
      when review_reason = 'source_link_hold_expired'
        or (review_state = 'held' and captured_at + interval '7 days' <= refreshed_at) then 'source_link_hold_expired'
      when review_state = 'dismissed' then 'dismissed'
      when review_state = 'held' then 'awaiting_source_link'
      when review_state in ('pending', 'needs_changes') or stage in ('queued', 'fetched') then
        case when stage = 'queued' and publish_deadline <= refreshed_at
            and (review_state is null or (review_state = 'pending' and flags <@ array['broker', 'date_estimated', 'rent_on_request']))
            then 'expired_before_publish'
          when 'source_link_missing' = any(flags) then 'source_link_missing'
          when cardinality(flags) > 0 or review_state = 'needs_changes' then 'flagged'
          else 'pending' end
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent') then stage
      when stage = 'extracted' and 'source_link_missing' = any(flags) then 'source_link_missing'
      when stage = 'extracted' then 'incomplete'
      when stage = 'withdrawn' and publish_deadline <= refreshed_at then 'expired_before_publish'
    end as reason
    from ingest_facts
  ), posts as (
    select captured_at, platform, channel_key, source_label, city, linkless, photo_eligible, with_photos, explore, live_now, reason
    from ingest_outcomes
    union all
    select c.captured_at, c.platform,
      coalesce(c.channel_key, private.capture_channel_key(c.platform, c.canonical_url),
        case when c.platform = 'reddit' and c.source_kind = 'reddit_api' then lower(c.source_handle) end),
      null::text, c.city, not private.usable_post_url(c.canonical_url), c.photo_eligible, c.with_photos, false, false,
      case when c.state = 'failed' then 'failed' else 'processing' end
    from capture_facts c
    where not exists (
      select 1 from private.ingest_items i where i.source_id = c.source_id
        and (i.external_id = c.external_id or (c.platform = 'facebook' and i.canonical_url = c.canonical_url))
    )
  ), classified as (
    select private.kolkata_day(p.captured_at) as day, p.platform,
      coalesce(channel.alias_of, p.channel_key, '__unattributed__') as channel_key,
      p.source_label, p.city, p.captured_at, p.linkless, p.photo_eligible, p.with_photos, p.live_now, p.reason,
      -- Each scanned row contributes to exactly one primary outcome.
      case
        when p.explore then 'explore'
        when p.reason in ('pending', 'flagged', 'source_link_missing', 'awaiting_source_link') then 'needs_review'
        when p.reason = 'processing' then 'processing'
        when p.reason = 'failed' then 'failed'
        when p.reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'incomplete', 'dismissed',
          'expired_before_publish', 'source_link_hold_expired') then 'wasted'
        else 'other'
      end as outcome
    from posts p
    left join private.capture_channels channel on channel.platform = p.platform and channel.channel_key = p.channel_key
      and p.platform in ('facebook', 'reddit', 'wa_channel')
  ), by_reason as (
    select day, platform, channel_key, city, outcome, reason, count(*) as scanned,
      count(*) filter (where live_now) as live_now, count(*) filter (where linkless) as linkless,
      count(*) filter (where with_photos) as with_photos, count(*) filter (where photo_eligible) as photo_eligible,
      max(captured_at) as last_captured_at, max(source_label) as source_label
    from classified group by day, platform, channel_key, city, outcome, reason
  ), daily as (
    select day, platform, channel_key, city, sum(scanned) as scanned,
      coalesce(sum(scanned) filter (where outcome = 'explore'), 0) as explore,
      sum(live_now) as live_now,
      coalesce(sum(scanned) filter (where outcome = 'needs_review'), 0) as needs_review,
      coalesce(sum(scanned) filter (where outcome = 'processing'), 0) as processing,
      coalesce(sum(scanned) filter (where outcome = 'wasted'), 0) as wasted,
      coalesce(sum(scanned) filter (where outcome = 'failed'), 0) as failed,
      coalesce(sum(scanned) filter (where outcome = 'other'), 0) as other,
      coalesce(sum(scanned) filter (where reason = 'duplicate'), 0) as duplicate,
      sum(linkless) as linkless, sum(with_photos) as with_photos, sum(photo_eligible) as photo_eligible,
      max(last_captured_at) as last_captured_at,
      coalesce(jsonb_object_agg(coalesce(reason, ''), scanned) filter (where outcome = 'wasted'), '{}'::jsonb) as waste_reasons
    from by_reason group by day, platform, channel_key, city
  ), channels as (
    select rollup.platform, rollup.channel_key, coalesce(max(rollup.source_label), max(channel.label)) as label
    from by_reason rollup
    left join private.capture_channels channel on channel.platform = rollup.platform and channel.channel_key = rollup.channel_key
      and rollup.platform in ('facebook', 'reddit', 'wa_channel')
    group by rollup.platform, rollup.channel_key
  )
  insert into private.channel_roi_snapshot (singleton, generated_at, payload)
  select true, refreshed_at, jsonb_build_object(
    'channels', coalesce((select jsonb_agg(to_jsonb(channels) order by platform, channel_key) from channels), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(daily) order by day, platform, channel_key, city) from daily), '[]'::jsonb)
  )
  on conflict (singleton) do update set generated_at = excluded.generated_at, payload = excluded.payload;
end
$$;

alter function private.refresh_channel_roi() owner to postgres;
revoke all on function private.refresh_channel_roi() from public, anon, authenticated, service_role;

select private.refresh_channel_roi();
