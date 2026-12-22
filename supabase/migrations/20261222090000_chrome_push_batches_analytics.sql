create table private.chrome_push_batches (
  id uuid primary key default gen_random_uuid(),
  pushed_at timestamptz not null default now(),
  platform text not null,
  source_handle text not null,
  received integer not null check (received >= 0),
  enqueued integer not null check (enqueued >= 0),
  duplicates integer not null check (duplicates >= 0),
  rejected integer not null default 0 check (rejected >= 0),
  with_links integer not null default 0 check (with_links >= 0),
  with_photos integer not null default 0 check (with_photos >= 0),
  sort text,
  backfilled boolean not null default false,
  is_synthetic boolean not null default false
);
create index chrome_push_batches_recent on private.chrome_push_batches (pushed_at desc, id desc);
alter table private.chrome_push_batches enable row level security;
revoke all on private.chrome_push_batches from public, anon, authenticated, service_role;

alter table private.chrome_push_inbox
  add column batch_id uuid references private.chrome_push_batches(id);
create index chrome_push_inbox_batch on private.chrome_push_inbox (batch_id) where batch_id is not null;

create function private.synthetic_capture(p_handle text, p_platform text, p_url text, p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select concat_ws(' ', p_handle, p_platform) ~* '(^|[ _.:/-])test($|[ _.:/-])'
    or concat_ws(' ', p_handle, p_platform, p_url, p_text) ilike '%example.invalid%'
    or coalesce(p_text, '') ilike '%[test]%'
$$;

revoke all on function private.synthetic_capture(text, text, text, text)
  from public, anon, authenticated, service_role;

with gaps as (
  select id, platform, source_handle, created_at, canonical_url, photos, sort,
    created_at - lag(created_at) over capture_order > interval '2 minutes' as new_batch
  from private.chrome_push_inbox
  where not private.synthetic_capture(source_handle, platform, canonical_url, raw_text)
  window capture_order as (partition by platform, source_handle order by created_at, id)
), sessions as materialized (
  select *, count(*) filter (where new_batch) over (
    partition by platform, source_handle order by created_at, id
  ) as session
  from gaps
), batches as materialized (
  select gen_random_uuid() as id, platform, source_handle, session, min(created_at) as pushed_at,
    count(*) as total, count(*) filter (where private.usable_post_url(canonical_url)) as with_links,
    count(*) filter (where jsonb_typeof(photos) = 'array' and photos <> '[]'::jsonb) as with_photos,
    max(sort) as sort
  from sessions
  group by platform, source_handle, session
), saved as (
  insert into private.chrome_push_batches (
    id, pushed_at, platform, source_handle, received, enqueued, duplicates, with_links, with_photos, sort, backfilled
  )
  select id, pushed_at, platform, source_handle, total, total, 0, with_links, with_photos, sort, true from batches
  returning id
)
update private.chrome_push_inbox inbox
set batch_id = saved.id
from sessions
join batches using (platform, source_handle, session)
join saved on saved.id = batches.id
where inbox.id = sessions.id;

create function public.enqueue_chrome_push_batch(p_items jsonb, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  push_id uuid;
  inserted integer;
  item_count integer := coalesce(jsonb_array_length(p_items), 0);
  rejected_count integer := coalesce((p_meta->>'rejected')::integer, 0);
begin
  insert into private.chrome_push_batches (
    platform, source_handle, received, enqueued, duplicates, rejected, with_links, with_photos, sort, is_synthetic
  )
  select coalesce(nullif(p_meta->>'platform', ''),
      case when count(distinct item.platform) > 1 then 'mixed' else max(item.platform) end, 'unknown'),
    coalesce(nullif(p_meta->>'source_handle', ''),
      case when count(distinct item.source_handle) > 1 then 'mixed' else max(item.source_handle) end, 'unknown'),
    coalesce((p_meta->>'received')::integer, item_count + rejected_count), 0, 0, rejected_count,
    count(*) filter (where private.usable_post_url(item.canonical_url)),
    count(*) filter (where jsonb_typeof(item.photos) = 'array' and item.photos <> '[]'::jsonb),
    coalesce(nullif(p_meta->>'sort', ''), max(nullif(item.sort, ''))),
    coalesce(bool_and(private.synthetic_capture(item.source_handle, item.platform, item.canonical_url, item.raw_text)), false)
  from jsonb_to_recordset(p_items) as item (
    platform text, source_handle text, canonical_url text, raw_text text, photos jsonb, sort text
  )
  returning id into push_id;

  insert into private.chrome_push_inbox (source_handle, platform, external_id, canonical_url, posted_at, raw_text, photos, seen_at, sort, date_source, batch_id)
  select distinct on (item.source_handle, item.external_id) item.source_handle, item.platform, item.external_id, item.canonical_url, item.posted_at,
    item.raw_text, coalesce(item.photos, '[]'::jsonb), item.seen_at, item.sort, item.date_source, push_id
  from rows from (jsonb_to_recordset(p_items) as (
    source_handle text, platform text, external_id text, canonical_url text,
    posted_at timestamptz, raw_text text, photos jsonb, seen_at timestamptz, sort text, date_source text
  )) with ordinality as item
  order by item.source_handle, item.external_id,
    (item.platform = 'facebook' and private.usable_post_url(item.canonical_url)) desc, item.ordinality
  -- Give the upgraded payload a new identity so an older claim cannot retire it.
  on conflict (source_handle, external_id) do update
  set id = gen_random_uuid(), canonical_url = excluded.canonical_url,
    posted_at = coalesce(excluded.posted_at, chrome_push_inbox.posted_at),
    raw_text = case when length(excluded.raw_text) >= length(chrome_push_inbox.raw_text)
      then excluded.raw_text else chrome_push_inbox.raw_text end,
    photos = case when excluded.photos <> '[]'::jsonb then excluded.photos else chrome_push_inbox.photos end,
    seen_at = coalesce(excluded.seen_at, chrome_push_inbox.seen_at),
    sort = coalesce(excluded.sort, chrome_push_inbox.sort),
    date_source = coalesce(excluded.date_source, chrome_push_inbox.date_source),
    batch_id = excluded.batch_id,
    state = 'pending', attempts = 0, last_error = null, processed_at = null, claimed_at = null, created_at = now()
  where chrome_push_inbox.platform = 'facebook' and excluded.platform = 'facebook'
    and nullif(btrim(chrome_push_inbox.canonical_url), '') is null
    and private.usable_post_url(excluded.canonical_url);
  get diagnostics inserted = row_count;
  update private.chrome_push_batches
  set enqueued = inserted, duplicates = item_count - inserted
  where id = push_id;
  return jsonb_build_object('enqueued', inserted, 'duplicate', item_count - inserted);
end
$$;

create or replace function public.enqueue_chrome_push_batch(p_items jsonb)
returns jsonb language sql security definer set search_path = '' as $$
  select public.enqueue_chrome_push_batch(p_items, null::jsonb)
$$;

revoke all on function public.enqueue_chrome_push_batch(jsonb), public.enqueue_chrome_push_batch(jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.enqueue_chrome_push_batch(jsonb), public.enqueue_chrome_push_batch(jsonb, jsonb)
  to service_role;

create function public.dev_recent_push_batches(p_limit integer default 25)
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
      select inbox.batch_id, inbox.state, case
        when listing.state = 'published' or request.state in ('approved', 'revoked') or item.stage = 'published'
          then 'published'
        when inbox.state = 'failed' then 'wasted'
        when inbox.state <> 'done' then null
        when request.state = 'dismissed' then 'wasted'
        when request.state in ('pending', 'needs_changes') then
          -- Match the age cutoff in the curator queue.
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
              < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed', 'extracted')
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
        count(*) filter (where state = 'done') as done, count(*) filter (where state = 'failed') as failed,
        count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued, count(*) filter (where outcome = 'wasted') as wasted
      from outcomes group by batch_id
    )
    select jsonb_build_object('fetched_at', now(), 'batches', coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'pushed_at', b.pushed_at, 'platform', b.platform, 'source_handle', b.source_handle,
      'received', b.received, 'enqueued', b.enqueued, 'duplicates', b.duplicates, 'rejected', b.rejected,
      'with_links', b.with_links, 'with_photos', b.with_photos, 'sort', b.sort, 'backfilled', b.backfilled,
      'pending', coalesce(t.pending, 0), 'done', coalesce(t.done, 0), 'failed', coalesce(t.failed, 0),
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'wasted', coalesce(t.wasted, 0)
    ) order by b.pushed_at desc, b.id desc), '[]'::jsonb))
    from recent b left join totals t on t.batch_id = b.id
  );
end
$$;

revoke all on function public.dev_recent_push_batches(integer) from public, anon, authenticated, service_role;
grant execute on function public.dev_recent_push_batches(integer) to authenticated;
