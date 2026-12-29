alter table private.ingest_items
  add column if not exists is_synthetic boolean not null default false,
  add column if not exists platform text,
  add column if not exists has_usable_url boolean not null default false;

create or replace function private.ingest_item_is_synthetic(p_url text, p_raw_text text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_url ilike '%example.invalid%', false)
    or coalesce(p_raw_text ilike '%[test]%' or p_raw_text ilike '%example.invalid%', false)
$$;
revoke all on function private.ingest_item_is_synthetic(text, text) from public, anon, authenticated, service_role;

create or replace function private.set_ingest_item_analytics()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select private.curation_platform(new.canonical_url, source.kind, source.handle)
    into new.platform
    from private.ingest_sources source where source.id = new.source_id;
  new.is_synthetic := private.ingest_item_is_synthetic(new.canonical_url, new.raw_text);
  new.has_usable_url := private.usable_post_url(new.canonical_url);
  return new;
end
$$;
alter function private.set_ingest_item_analytics() owner to postgres;
revoke all on function private.set_ingest_item_analytics() from public, anon, authenticated, service_role;

-- The stored URL and source reference are canonical_url and source_id.
-- Backfill only rows whose platform has yet to be initialized.
update private.ingest_items item
set is_synthetic = private.ingest_item_is_synthetic(item.canonical_url, item.raw_text),
    platform = private.curation_platform(item.canonical_url, source.kind, source.handle),
    has_usable_url = private.usable_post_url(item.canonical_url)
from private.ingest_sources source
where source.id = item.source_id and item.platform is null;

create or replace trigger ingest_item_analytics_insert
before insert on private.ingest_items
for each row execute function private.set_ingest_item_analytics();

create or replace trigger ingest_item_analytics_update
before update of raw_text, canonical_url, source_id, external_id on private.ingest_items
for each row when (
  old.raw_text is distinct from new.raw_text or old.canonical_url is distinct from new.canonical_url
  or old.source_id is distinct from new.source_id or old.external_id is distinct from new.external_id
)
execute function private.set_ingest_item_analytics();

drop function if exists private.refresh_analytics();

create or replace function private.refresh_analytics(p_days integer default 3)
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s'
set work_mem = '16MB' as $$
declare
  refreshed_at timestamptz := now();
  today date := private.kolkata_day(refreshed_at);
  rebuild_from date;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0)) then return; end if;
  rebuild_from := case when exists (select 1 from private.analytics_daily)
    then today - (greatest(coalesce(p_days, 3), 1) - 1) else today - 39 end;

  with contact_facts as materialized (
    select cp.listing_id, (array_agg(cp.source_url
        order by (cp.revoked_at is null) desc, cp.verified_at desc nulls last, cp.id)
        filter (where cp.source_url is not null))[1] as source_url,
      max(cp.revoked_at) as revoked_at,
      coalesce(bool_or(cp.source_url ~* 'example[.]invalid'), false) as synthetic
    from private.contact_paths cp group by cp.listing_id
  ), listing_facts as materialized (
    select l.id, l.state, l.first_seen_at, l.expires_at, city.slug as city,
      private.curation_platform(coalesce(contact.source_url, origin.canonical_url), origin.kind, origin.handle) as source,
      case when l.state in ('taken', 'unpublished') then coalesce(l.removed_at, contact.revoked_at) end as removed_ts
    from private.listings l
    join private.localities locality on locality.id = l.locality_id
    join private.cities city on city.id = locality.city_id
    left join contact_facts contact on contact.listing_id = l.id
    left join lateral (
      select i.canonical_url, s.kind, s.handle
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
  ), exits as (
    select l.*, least(removed_ts, expires_at) as exit_at,
      case when expires_at is not null and (removed_ts is null or expires_at <= removed_ts)
        then 'expired' else state end as exit_reason
    from listing_facts l
  ), ingest_facts as (
    select i.id, i.seen_at, i.stage, city.slug as city, capture.id is not null as capture_failed,
      case when i.stage <> 'failed' then capture.processed_at end as capture_failed_at,
      i.platform as source,
      request.state as review_state, request.reason as review_reason, request.listing_id, request.reviewed_at, published.first_seen_at as published_at,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
    left join private.chrome_push_inbox capture on capture.source_handle = s.handle
      and capture.external_id = i.external_id and capture.state = 'failed' and capture.created_at <= refreshed_at
      and coalesce(capture.canonical_url, '') not ilike '%example.invalid%'
      and capture.raw_text not ilike '%[test]%' and capture.raw_text not ilike '%example.invalid%'
    left join lateral (
      select r.state, r.reason, r.listing_id, r.reviewed_at, r.flags, r.preview
      from private.share_requests r
      where r.id = i.share_request_id or r.ingest_item_id = i.id
      order by (r.id is not distinct from i.share_request_id) desc limit 1
    ) request on true
    left join listing_facts published on published.id = request.listing_id
    where (request.listing_id is null or published.id is not null)
      and i.seen_at <= refreshed_at
      and not i.is_synthetic
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
  ), ingest_outcomes as materialized (
    -- Approval and dismissal are share-request outcomes; both can leave the item queued.
    -- Dated-out entries whose share request is gone or that hold only publishable flags expire out of review.
    select *, case
      when listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published' then null
      when stage = 'failed' or capture_failed then 'failed'
      when review_reason = 'source_link_hold_expired'
        or (review_state = 'held' and seen_at + interval '7 days' <= refreshed_at) then 'source_link_hold_expired'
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
  ), capture_facts as materialized (
    select coalesce(inbox.processed_at, inbox.created_at) as outcome_at, inbox.state,
      private.curation_platform(inbox.canonical_url, source.kind, inbox.source_handle) as source,
      coalesce(city.slug, 'pune') as city
    from private.chrome_push_inbox inbox
    left join lateral (
      select s.id, s.kind, s.city_id from private.ingest_sources s
      where s.handle = inbox.source_handle
      order by (s.kind = 'chrome_push') desc, s.id limit 1
    ) source on true
    left join private.cities city on city.id = source.city_id
    where inbox.state in ('failed', 'pending', 'processing')
      and inbox.created_at <= refreshed_at
      and coalesce(inbox.canonical_url, '') not ilike '%example.invalid%'
      and inbox.raw_text not ilike '%[test]%' and inbox.raw_text not ilike '%example.invalid%'
      and not exists (
        select 1 from private.ingest_items i
        where i.source_id = source.id and i.external_id = inbox.external_id
      )
  ), excluded_sessions as materialized (
    select distinct e.session_id
    from private.analytics_events e
    left join private.user_profiles profile on profile.user_id = e.user_id
    left join private.curator_roles curator on curator.user_id = e.user_id
    where curator.user_id is not null or profile.is_test or profile.email ilike '%@example.invalid'
  ), synthetic_catalog as materialized (
    select 'vacancy' as kind, l.id from private.listings l
    left join contact_facts contact on contact.listing_id = l.id
    where l.is_test or l.is_demo or l.title ilike '%[test]%' or contact.synthetic
    union all
    select 'place', p.id from private.properties p where p.is_demo or p.title ilike '%[test]%'
  ), traffic as materialized (
    select private.kolkata_day(e.created_at) as day, e.event_type, e.session_id
    from private.analytics_events e
    left join lateral (
      select regexp_match(e.path, '^/(listing|place)/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:/|[?#]|$)', 'i') as parts
      where e.listing_id is null and e.path ~* '^/(listing|place)/'
    ) path on true
    where e.event_type in ('page_view', 'listing_view', 'contact_click') and e.created_at <= refreshed_at
      and e.path !~* '^/(curator|analytics)(/|[?#]|$)' and e.path not ilike '%example.invalid%'
      and e.path not ilike '%[test]%'
      and not exists (select 1 from excluded_sessions x where x.session_id = e.session_id)
      and not exists (
        select 1 from synthetic_catalog c
        where c.id = coalesce(e.listing_id, (path.parts[2])::uuid)
          and c.kind = coalesce(e.listing_kind, case lower(path.parts[1]) when 'listing' then 'vacancy' else 'place' end)
      )
  ), raw_daily as (
    select private.kolkata_day(first_seen_at) as day, 'added' as metric, source, city, '' as reason, 1 as value
    from listing_facts
    union all
    select private.kolkata_day(a.first_seen_at), 'archived', a.source, a.city, '', 1
    from private.rentmeup_archive a where a.first_seen_at <= refreshed_at
      and a.canonical_url not ilike '%example.invalid%' and a.title not ilike '%[test]%'
    union all
    select private.kolkata_day(exit_at), 'removed', source, city, exit_reason, 1
    from exits where exit_at <= refreshed_at and exit_reason in ('expired', 'taken', 'unpublished')
    union all
    select private.kolkata_day(p.created_at), 'signups', '', '', '', 1
    from private.user_profiles p
    where not p.is_test and coalesce(p.email, '') not ilike '%@example.invalid%' and p.created_at <= refreshed_at
    union all
    select private.kolkata_day(case reason
      when 'failed' then coalesce(capture_failed_at, seen_at)
      when 'dismissed' then coalesce(reviewed_at, seen_at)
      when 'source_link_hold_expired' then seen_at + interval '7 days'
      when 'expired_before_publish' then publish_deadline else seen_at end), case when reason = 'failed' then 'failed' else 'wasted' end, source, city, reason, 1
    from ingest_outcomes where reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed',
      'incomplete', 'dismissed', 'expired_before_publish', 'source_link_hold_expired')
    union all
    select private.kolkata_day(coalesce(published_at, reviewed_at, seen_at)), 'ingest_published', source, city, '', 1
    from ingest_outcomes where listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published'
    union all
    select private.kolkata_day(outcome_at), 'failed', source, city, 'failed', 1
    from capture_facts where state = 'failed' and outcome_at <= refreshed_at
    union all
    select day, 'traffic', '', '', event_type, count(*)::integer
    from traffic where day >= rebuild_from group by day, event_type
    union all
    select day, 'traffic', '', '', 'sessions', count(distinct session_id)::integer
    from traffic where day >= rebuild_from group by day
  ), rebuilt as materialized (
    select day, metric, source, city, reason, sum(value)::integer as value
    from raw_daily where day between rebuild_from and today
    group by day, metric, source, city, reason
  ), upserted as (
    insert into private.analytics_daily as stored (day, metric, source, city, reason, value)
    select day, metric, source, city, reason, value from rebuilt
    on conflict (day, metric, source, city, reason) do update set value = excluded.value
    where stored.value is distinct from excluded.value
  ), removed as (
    -- An outcome can disappear when its item moves to a different bucket.
    delete from private.analytics_daily stored
    where stored.day between rebuild_from and today
      and not exists (
        select 1 from rebuilt where (rebuilt.day, rebuilt.metric, rebuilt.source, rebuilt.city, rebuilt.reason)
          = (stored.day, stored.metric, stored.source, stored.city, stored.reason)
      )
  ), daily as materialized (
    select * from rebuilt
    union all
    select * from private.analytics_daily where day < rebuild_from
  ), series as (
    select metric, jsonb_agg(jsonb_build_array(day, source, city, reason, value)
      order by day, source, city, reason) as rows
    from daily where day >= today - 89 group by metric
  ), scoped_counts as materialized (
    select metric, source, city, reason, sum(value) as value, min(day) as first_day
    from (
      select metric, source, city, reason, value, day from daily
        where metric <> 'traffic' or reason <> 'sessions'
      union all
      select 'live', source, city, '', 1, null::date from exits where state = 'published' and expires_at > refreshed_at
      union all
      select 'date_unknown_removals', source, city, '', 1, null::date from exits
        where state in ('taken', 'unpublished') and (exit_at is null or exit_at > refreshed_at)
      union all
      select 'review', source, city, reason, 1, null::date from ingest_outcomes
        where reason in ('pending', 'flagged', 'source_link_missing')
      union all
      select 'hold', source, city, reason, 1, null::date from ingest_outcomes
        where reason = 'awaiting_source_link'
      union all
      select 'review', source, city, 'capture_pending', 1, null::date from capture_facts where state <> 'failed'
    ) counts
    group by metric, source, city, reason
  ), totals as (
    select metric, sum(value) as value from scoped_counts group by metric
  ), sessions as (
    select count(distinct session_id) filter (where day >= today - 6) as d7,
      count(distinct session_id) filter (where day >= today - 29) as d30,
      count(distinct session_id) filter (where day >= today - 89) as d90,
      count(distinct session_id) as all_time
    from traffic
  )
  insert into private.analytics_snapshot (singleton, generated_at, payload)
  select true, refreshed_at, jsonb_build_object(
    'as_of_day', today,
    'totals', (select jsonb_object_agg(key.metric, coalesce(t.value, 0))
      from (values ('added'), ('removed'), ('wasted'), ('failed'), ('archived'), ('signups'), ('date_unknown_removals'))
        key(metric) left join totals t using (metric)),
    'live_now', coalesce((select value from totals where metric = 'live'), 0),
    'in_review', jsonb_build_object(
      'total', coalesce((select value from totals where metric = 'review'), 0),
      'source_link_missing', coalesce((select sum(value) from scoped_counts
        where metric = 'review' and reason = 'source_link_missing'), 0)),
    'awaiting_source_link', coalesce((select value from totals where metric = 'hold'), 0),
    'period_sessions', jsonb_build_object('7d', sessions.d7, '30d', sessions.d30, '90d', sessions.d90, 'all', sessions.all_time),
    'daily', (select jsonb_object_agg(key.metric, coalesce(series.rows, '[]'::jsonb))
      from (values ('added'), ('removed'), ('wasted'), ('failed'), ('archived'), ('signups'), ('traffic'), ('ingest_published'))
        key(metric) left join series using (metric)),
    'dimensions', jsonb_build_object(
      'cities', coalesce((select jsonb_agg(distinct city order by city) from scoped_counts where city <> ''), '[]'::jsonb),
      'sources', coalesce((select jsonb_agg(distinct source order by source) from scoped_counts where source <> ''), '[]'::jsonb)),
    'breakdown', coalesce((select jsonb_agg(jsonb_build_array(metric, source, city, reason, value, first_day)
      order by metric, source, city, reason) from scoped_counts), '[]'::jsonb)
  )
  from sessions
  on conflict (singleton) do update set generated_at = excluded.generated_at, payload = excluded.payload;
end
$$;

alter function private.refresh_analytics(integer) owner to postgres;
revoke all on function private.refresh_analytics(integer) from public, anon, authenticated, service_role;

create or replace function private.refresh_channel_roi()
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s'
set work_mem = '16MB' as $$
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
      not (i.has_usable_url or private.usable_post_url(capture.canonical_url)) as linkless,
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
      when s.kind = 'chrome_push' and i.platform = 'facebook' then 'facebook'
      when s.kind = 'tg_channel' then 'telegram'
      when s.kind = 'reddit_api'
        or (s.kind = 'chrome_push' and s.handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')) then 'reddit'
      when s.kind = 'wa_export' and (s.handle ~ '^wa_channel($|_)'
        or private.capture_channel_key('wa_channel', i.canonical_url) is not null) then 'wa_channel'
      when i.platform in ('telegram', 'nobroker', 'magicbricks', 'nextflat', 'rentmeup') then i.platform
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
      and not i.is_synthetic
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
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

create or replace function public.dev_refresh_analytics()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  perform pg_advisory_xact_lock(hashtext('private.refresh_analytics'));
  perform pg_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0));
  perform pg_advisory_xact_lock(hashtextextended('gharjanahai-refresh-channel-roi', 0));
  perform private.refresh_analytics();
  perform private.refresh_channel_roi();
  return public.dev_analytics();
end
$$;

alter function public.dev_refresh_analytics() owner to postgres;
revoke all on function public.dev_refresh_analytics() from public, anon, authenticated, service_role;
grant execute on function public.dev_refresh_analytics() to authenticated;
notify pgrst, 'reload schema';
