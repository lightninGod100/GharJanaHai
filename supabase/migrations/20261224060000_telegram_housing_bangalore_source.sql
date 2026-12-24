-- The source handle identifies the city to the poller. The preview URL identifies the Telegram channel.
insert into private.ingest_sources (city_id, kind, handle, label, config, enabled, consent_note, cadence_minutes, expected_daily)
values (
  (select id from private.cities where slug = 'bengaluru'),
  'tg_channel', 'HousingBangalore_bengaluru', 'Housing Bangalore (Telegram)',
  '{"url":"https://t.me/s/HousingBangalore","access":"Public Telegram channel post"}',
  true, 'Public Telegram web preview', 30, 20
)
on conflict (kind, handle) do nothing;

alter table private.capture_channels
  drop constraint capture_channels_platform_check,
  add constraint capture_channels_platform_check check (platform in ('facebook', 'reddit', 'wa_channel', 'telegram'));

insert into private.capture_channels (platform, channel_key, label)
values ('telegram', 'housingbangalore', 'Housing Bangalore')
on conflict (platform, channel_key) do nothing;

create or replace function private.capture_channel_key(p_platform text, p_url text)
returns text language sql immutable set search_path = '' as $$
  select case p_platform
    when 'facebook' then case when lower(parts[1]) <> all (
      array['feed', 'discover', 'joins', 'search', 'notifications', 'create']) then lower(parts[1]) end
    when 'reddit' then lower(parts[1])
    when 'telegram' then lower(parts[1])
    when 'wa_channel' then parts[1]
  end
  from (select regexp_match(p_url, case p_platform
    when 'facebook' then '^https://(?:(?:www|m)\.)?facebook\.com/groups/([a-z0-9._-]+)(?:[/?#]|$)'
    when 'reddit' then '^https://(?:(?:www|old|new)\.)?reddit\.com/r/([a-z0-9_]+)(?:[/?#]|$)'
    when 'telegram' then '^https://t\.me/(?:s/)?([a-z0-9_]+)(?:/[0-9]+)?/?(?:[?#].*)?$'
    when 'wa_channel' then '^https://(?:(?:www|web)\.)?whatsapp\.com/channel/([a-z0-9_-]+)(?:[/?#]|$)'
  end, 'i') as parts) matched
$$;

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
      coalesce(private.capture_channel_key(platform.key, i.canonical_url), capture.channel_key,
        private.capture_channel_key(platform.key, capture.canonical_url),
        case
          when s.kind = 'reddit_api' then lower(s.handle)
          when s.kind = 'tg_channel' then coalesce(private.capture_channel_key('telegram', s.config->>'url'), lower(s.handle))
        end) as channel_key,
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
    cross join lateral (select case
      when s.kind = 'chrome_push' and private.curation_platform(i.canonical_url, s.kind, s.handle) = 'facebook' then 'facebook'
      when s.kind = 'tg_channel' then 'telegram'
      when s.kind = 'reddit_api'
        or (s.kind = 'chrome_push' and s.handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')) then 'reddit'
      when s.kind = 'wa_export' and (s.handle ~ '^wa_channel($|_)'
        or private.capture_channel_key('wa_channel', i.canonical_url) is not null) then 'wa_channel'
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
    select captured_at, platform, channel_key, city, linkless, photo_eligible, with_photos, explore, live_now, reason
    from ingest_outcomes
    union all
    select c.captured_at, c.platform,
      coalesce(c.channel_key, private.capture_channel_key(c.platform, c.canonical_url),
        case when c.platform = 'reddit' and c.source_kind = 'reddit_api' then lower(c.source_handle) end),
      c.city, not private.usable_post_url(c.canonical_url), c.photo_eligible, c.with_photos, false, false,
      case when c.state = 'failed' then 'failed' else 'processing' end
    from capture_facts c
    where not exists (
      select 1 from private.ingest_items i where i.source_id = c.source_id
        and (i.external_id = c.external_id or (c.platform = 'facebook' and i.canonical_url = c.canonical_url))
    )
  ), classified as (
    select private.kolkata_day(p.captured_at) as day, p.platform,
      coalesce(channel.alias_of, p.channel_key, '__unattributed__') as channel_key,
      p.city, p.captured_at, p.linkless, p.photo_eligible, p.with_photos, p.live_now, p.reason,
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
  ), by_reason as (
    select day, platform, channel_key, city, outcome, reason, count(*) as scanned,
      count(*) filter (where live_now) as live_now, count(*) filter (where linkless) as linkless,
      count(*) filter (where with_photos) as with_photos, count(*) filter (where photo_eligible) as photo_eligible,
      max(captured_at) as last_captured_at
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
    select distinct daily.platform, daily.channel_key, channel.label
    from daily left join private.capture_channels channel using (platform, channel_key)
  )
  insert into private.channel_roi_snapshot (singleton, generated_at, payload)
  select true, refreshed_at, jsonb_build_object(
    'channels', coalesce((select jsonb_agg(to_jsonb(channels) order by platform, channel_key) from channels), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(daily) order by day, platform, channel_key, city) from daily), '[]'::jsonb)
  )
  on conflict (singleton) do update set generated_at = excluded.generated_at, payload = excluded.payload;
end
$$;

-- Load pg_trgm so a fresh migration session can set its function-local threshold.
select extensions.similarity('a', 'b');

create or replace function public.ingest_check_item(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text,
  p_phone_hashes text[]
)
returns jsonb language plpgsql stable security definer set search_path = '' set pg_trgm.similarity_threshold = '0.85' as $$
declare
  existing_id uuid;
  reason text;
  url_key text := lower(rtrim(p_canonical_url, '/'));
  recent timestamptz := now() - interval '21 days';
  phone_clusters integer;
  heal jsonb;
  candidate record;
  input_ready boolean := false;
  input_text text;
  input_gender text;
  input_rents integer[];
  input_city uuid;
  input_locality uuid;
  candidate_text text;
  candidate_gender text;
  candidate_rents integer[];
  candidate_city uuid;
  telegram_city uuid;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id
      and (i.stage <> 'failed' or i.run_id is not null);
  if found then reason := 'external_id'; end if;

  -- A channel URL without a post ID is shared by distinct posts.
  if reason is null and url_key is not null
    and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
    select i.id into existing_id from private.ingest_items i
      where i.canonical_url is not null and i.stage <> 'failed' and lower(rtrim(i.canonical_url, '/')) = url_key
      order by i.seen_at, i.id limit 1;
    if not found then
      select v.id into existing_id from private.visible_vacancies v
        where lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
    end if;
    if found then reason := 'canonical_url'; end if;
  end if;

  if reason is null and (p_text_hash is not null or length(p_norm_text) >= 40) then
    -- A city-scoped Telegram channel should not lose a post to a different city's text fingerprint.
    select s.city_id into telegram_city
      from private.ingest_sources s join private.cities c on c.id = s.city_id
      where s.id = p_source_id and s.kind = 'tg_channel' and c.slug <> 'pune';
  end if;

  if reason is null and p_text_hash is not null then
    select i.id into existing_id from private.ingest_items i
      where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and (telegram_city is null or exists (
          select 1 from private.ingest_sources s where s.id = i.source_id and s.city_id = telegram_city
        ))
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
      order by i.seen_at, i.id limit 1;
    if found then reason := 'text_hash'; end if;
  end if;

  if reason is null and length(p_norm_text) >= 40 then
    -- Keep the indexed trigram search independent of post classification. Only inspect candidates
    -- that pass it, starting with the best, and stop at the first compatible one.
    for candidate in
      select i.id, i.norm_text, i.source_id from private.ingest_items i
      where i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
        and i.norm_text operator(extensions.%) p_norm_text
        and (telegram_city is null or exists (
          select 1 from private.ingest_sources s where s.id = i.source_id and s.city_id = telegram_city
        ))
      order by extensions.similarity(i.norm_text, p_norm_text) desc, i.seen_at, i.id
    loop
      if not input_ready then
        input_text := btrim(regexp_replace(lower(p_norm_text), '[^[:alnum:]]+', ' ', 'g'));
        input_gender := private.ingest_fuzzy_gender(input_text);
        input_rents := private.ingest_fuzzy_rents(lower(p_norm_text));
        select s.city_id into input_city from private.ingest_sources s where s.id = p_source_id;
        input_locality := private.ingest_fuzzy_locality(input_text, input_city);
        input_ready := true;
      end if;

      candidate_text := btrim(regexp_replace(lower(candidate.norm_text), '[^[:alnum:]]+', ' ', 'g'));
      candidate_gender := private.ingest_fuzzy_gender(candidate_text);
      if input_gender <> candidate_gender then continue; end if;

      candidate_rents := private.ingest_fuzzy_rents(lower(candidate.norm_text));
      -- An overlapping rent or missing evidence on either side leaves the candidate eligible.
      if not (input_rents && candidate_rents) then continue; end if;

      candidate_city := input_city;
      if candidate.source_id is distinct from p_source_id then
        select s.city_id into candidate_city from private.ingest_sources s where s.id = candidate.source_id;
      end if;
      if input_locality <> private.ingest_fuzzy_locality(candidate_text, candidate_city) then continue; end if;

      existing_id := candidate.id;
      reason := 'similar_text';
      exit;
    end loop;
  end if;

  select count(*) into phone_clusters
  from private.ingest_clusters c
  join (
    select id from private.ingest_clusters where primary_phone_hash = any(p_phone_hashes)
    union
    select cluster_id from private.ingest_items where phone_hashes && p_phone_hashes and cluster_id is not null
  ) matches on matches.id = c.id
  where c.last_posted_at >= now() - interval '30 days';
  if reason in ('external_id', 'text_hash', 'similar_text') and private.usable_post_url(p_canonical_url)
    and url_key ~ '^https://(www[.])?facebook[.]com/' then
    select jsonb_build_object('id', i.id, 'stage', i.stage, 'text', i.raw_text,
      'flags', array_remove(i.flags || coalesce(request.flags, '{}'::text[]), 'source_link_missing'),
      'needs_rent_check', true,
      'rent', (select charge->'amount_inr' from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type' = 'rent' and charge->>'state' = 'amount' limit 1))
    into heal
    from private.ingest_items i
    join private.ingest_sources source on source.id = i.source_id and source.kind = 'chrome_push'
      and source.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr')
    left join private.share_requests request on request.id = i.share_request_id
    where i.id = existing_id and i.source_id = p_source_id and i.run_id is null
      and i.stage in ('queued', 'extracted') and nullif(btrim(i.canonical_url), '') is null
      and (i.stage = 'extracted' or request.state = 'pending'
        or (request.state = 'held' and i.seen_at > now() - interval '7 days'))
      and not exists (select 1 from private.ingest_items linked
        where linked.canonical_url is not null and lower(rtrim(linked.canonical_url, '/')) = url_key)
      and not exists (select 1 from private.visible_vacancies linked
        where lower(rtrim(linked.source_url, '/')) = url_key);
  end if;

  return jsonb_build_object(
    'duplicate', reason is not null, 'reason', reason, 'existing_id', existing_id, 'phone_clusters_30d', phone_clusters, 'link_heal', heal
  );
end
$$;
