alter table private.ingest_sources add column city_id uuid references private.cities(id);
update private.ingest_sources set city_id = (select id from private.cities where slug = 'pune');
alter table private.ingest_sources alter column city_id set not null;

-- The Chrome source RPC only looks up existing sources. Default new source inserts centrally.
create function private.default_ingest_city()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from private.cities where slug = 'pune';
$$;
revoke all on function private.default_ingest_city() from public, anon, authenticated, service_role;
grant execute on function private.default_ingest_city() to gjh_ingest_writer;
alter table private.ingest_sources alter column city_id set default private.default_ingest_city();

alter table private.listings
  add column removed_at timestamptz,
  add column removed_via text check (removed_via in ('owner', 'curator', 'system'));

update private.listings l
set removed_at = revocation.revoked_at
from (
  select listing_id, max(revoked_at) as revoked_at
  from private.contact_paths where revoked_at is not null group by listing_id
) revocation
where l.id = revocation.listing_id and l.state in ('taken', 'unpublished');

create function private.record_listing_exit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if old.state = 'published' and new.state in ('taken', 'unpublished') then
    new.removed_at := now();
    new.removed_via := case
      when actor is not null and actor = old.owner_id then 'owner'
      when public.is_dev_user() then 'curator'
      else 'system'
    end;
  elsif old.state <> 'published' and new.state = 'published' then
    new.removed_at := null;
    new.removed_via := null;
  end if;
  return new;
end
$$;
revoke all on function private.record_listing_exit() from public, anon, authenticated, service_role;
create trigger record_listing_exit before update of state on private.listings
for each row when (old.state is distinct from new.state) execute function private.record_listing_exit();

create table private.analytics_daily (
  day date,
  metric text,
  source text,
  city text,
  reason text,
  value integer not null,
  primary key (day, metric, source, city, reason)
);

create index analytics_share_request_listing_idx on private.share_requests (listing_id) where listing_id is not null;
create index analytics_ingest_share_request_idx on private.ingest_items (share_request_id) where share_request_id is not null;

create table private.analytics_snapshot (
  singleton boolean primary key default true check (singleton),
  generated_at timestamptz not null,
  payload jsonb not null
);

alter table private.analytics_daily enable row level security;
alter table private.analytics_snapshot enable row level security;
revoke all on private.analytics_daily, private.analytics_snapshot from public, anon, authenticated, service_role;

create function private.refresh_analytics()
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  refreshed_at timestamptz := now();
  today date := private.kolkata_day(refreshed_at);
  rebuild_from date;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0)) then return; end if;
  rebuild_from := case when exists (select 1 from private.analytics_snapshot where singleton)
    then today - 39 else '-infinity'::date end;

  delete from private.analytics_daily where day >= rebuild_from;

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
    select i.id, i.seen_at, i.stage, city.slug as city,
      private.curation_platform(i.canonical_url, s.kind, s.handle) as source,
      request.state as review_state, request.listing_id, request.reviewed_at, published.first_seen_at as published_at,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
    left join lateral (
      select r.state, r.listing_id, r.reviewed_at, r.flags, r.preview
      from private.share_requests r
      where r.id = i.share_request_id or r.ingest_item_id = i.id
      order by (r.id is not distinct from i.share_request_id) desc limit 1
    ) request on true
    left join listing_facts published on published.id = request.listing_id
    where (request.listing_id is null or published.id is not null)
      and i.seen_at <= refreshed_at
      and coalesce(i.canonical_url, '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%example.invalid%'
  ), ingest_outcomes as materialized (
    -- Approval and dismissal are share-request outcomes; both can leave the item queued.
    -- Dated-out entries whose share request is gone or that hold only publishable flags expire out of review.
    select *, case
      when listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published' then null
      when review_state = 'dismissed' then 'dismissed'
      when review_state in ('pending', 'needs_changes') or stage in ('queued', 'fetched') then
        case when stage = 'queued' and publish_deadline <= refreshed_at
            and (review_state is null or (review_state = 'pending' and flags <@ array['broker', 'date_estimated', 'rent_on_request']))
            then 'expired_before_publish'
          when 'source_link_missing' = any(flags) then 'source_link_missing'
          when cardinality(flags) > 0 or review_state = 'needs_changes' then 'flagged'
          else 'pending' end
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed') then stage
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
      and ((inbox.state = 'failed' and inbox.last_error is distinct from 'Ingest pipeline rejected the extraction') or not exists (
        select 1 from private.ingest_items i where i.source_id = source.id and i.external_id = inbox.external_id
      ))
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
      when 'dismissed' then coalesce(reviewed_at, seen_at)
      when 'expired_before_publish' then publish_deadline else seen_at end), 'wasted', source, city, reason, 1
    from ingest_outcomes where reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed',
      'incomplete', 'dismissed', 'expired_before_publish')
    union all
    select private.kolkata_day(coalesce(published_at, reviewed_at, seen_at)), 'ingest_published', source, city, '', 1
    from ingest_outcomes where listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published'
    union all
    select private.kolkata_day(outcome_at), 'wasted', source, city, 'failed', 1
    from capture_facts where state = 'failed' and outcome_at <= refreshed_at
    union all
    select day, 'traffic', '', '', event_type, count(*)::integer
    from traffic where day >= rebuild_from group by day, event_type
    union all
    select day, 'traffic', '', '', 'sessions', count(distinct session_id)::integer
    from traffic where day >= rebuild_from group by day
  ), inserted as (
    insert into private.analytics_daily (day, metric, source, city, reason, value)
    select day, metric, source, city, reason, sum(value)::integer from raw_daily
    where day between rebuild_from and today group by day, metric, source, city, reason
    returning *
  ), daily as materialized (
    select * from inserted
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
      from (values ('added'), ('removed'), ('wasted'), ('archived'), ('signups'), ('date_unknown_removals'))
        key(metric) left join totals t using (metric)),
    'live_now', coalesce((select value from totals where metric = 'live'), 0),
    'in_review', jsonb_build_object(
      'total', coalesce((select value from totals where metric = 'review'), 0),
      'source_link_missing', coalesce((select sum(value) from scoped_counts
        where metric = 'review' and reason = 'source_link_missing'), 0)),
    'period_sessions', jsonb_build_object('7d', sessions.d7, '30d', sessions.d30, '90d', sessions.d90, 'all', sessions.all_time),
    'daily', (select jsonb_object_agg(key.metric, coalesce(series.rows, '[]'::jsonb))
      from (values ('added'), ('removed'), ('wasted'), ('archived'), ('signups'), ('traffic'), ('ingest_published'))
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

revoke all on function private.refresh_analytics() from public, anon, authenticated, service_role;

create function public.dev_analytics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  snapshot jsonb;
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;
  select payload || jsonb_build_object('generated_at', generated_at) into snapshot
  from private.analytics_snapshot where singleton;
  return snapshot;
end
$$;
revoke all on function public.dev_analytics() from public, anon, authenticated, service_role;
grant execute on function public.dev_analytics() to authenticated;

-- Leave initial backfill out of the DDL transaction so ALTER TABLE private.listings
-- never holds an ACCESS EXCLUSIVE lock across a full rollup. Run private.refresh_analytics()
-- after migration or let the next hourly pg_cron tick populate the snapshot.

-- Set the statement timeout before the SELECT so it applies to the whole refresh.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('gharjanahai-refresh-analytics', '7 * * * *',
      'set statement_timeout = ''25s''; select private.refresh_analytics()');
  end if;
end
$$;
