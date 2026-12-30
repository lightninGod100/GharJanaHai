\set ON_ERROR_STOP on
-- Scratch database at 20261230010000. Keep now() fixed for exact JSON comparisons.
begin;
insert into auth.users (id, email) values
  ('a1230000-0000-4000-8000-000000000001', 'recent-curator@example.com'),
  ('a1230000-0000-4000-8000-000000000002', 'recent-reader@example.com');
insert into private.curator_roles (user_id) values ('a1230000-0000-4000-8000-000000000001');

insert into private.chrome_push_batches (id, platform, source_handle, received, enqueued, duplicates, pushed_at)
select md5('batch'||n)::uuid, 'facebook', 'fb_chrome_pune', 5, 5, 0, now() + (60 - n) * interval '1 minute'
from generate_series(1, 55) n;
insert into private.ingest_runs (id, source_id, started_at, finished_at, status)
select md5('run'||n)::uuid, id, now() + (60 - n) * interval '1 minute', now() + interval '1 hour', 'ok'
from private.ingest_sources cross join generate_series(1, 55) n where handle = 'flatmate_pg_pune';

insert into private.chrome_push_inbox (batch_id, platform, source_handle, external_id, raw_text, canonical_url, state)
select md5('batch1')::uuid, 'facebook', 'fb_chrome_pune', 'recent-'||n,
  repeat('body ', 800) || case when n = 4 then '[TEST]' else '' end,
  case when n = 5 then 'https://example.invalid' end, 'done'
from generate_series(1,5) n;
insert into private.ingest_items (source_id, run_id, external_id, stage)
select public.ingest_chrome_source('fb_chrome_pune'), md5('run1')::uuid, 'recent-'||n, 'queued'
from generate_series(1,3) n;
-- The explicit link on item 1 must win over its dismissed reverse link.
insert into private.share_requests (owner_id, create_key, input_kind, preview, state, ingest_item_id)
select 'a1230000-0000-4000-8000-000000000001', gen_random_uuid(), 'paste', '{}',
  case when external_id = 'recent-1' then 'dismissed' else 'pending' end, id
from private.ingest_items where run_id = md5('run1')::uuid and external_id <> 'recent-3';
update private.ingest_items set share_request_id = (
  select id from private.share_requests where owner_id = 'a1230000-0000-4000-8000-000000000001' and state = 'pending'
) where run_id = md5('run1')::uuid and external_id = 'recent-1';

set local request.jwt.claim.sub = 'a1230000-0000-4000-8000-000000000001';
create temp table baseline as
select n, public.dev_recent_push_batches(n) as pushes, public.dev_recent_ingest_runs(n) as polls
from unnest(array[null, 0, 1, 25, 30, 60]) n;
grant select on baseline to authenticated;

\ir ../../supabase/migrations/20261230020000_optimize_recent_activity_rpcs.sql
\ir ../../supabase/migrations/20261230020000_optimize_recent_activity_rpcs.sql

set local role authenticated;
do $$
begin
  if exists (select from baseline where pushes is distinct from public.dev_recent_push_batches(n)
    or polls is distinct from public.dev_recent_ingest_runs(n)) then
    raise exception 'Recent activity JSON changed';
  end if;
  if not (public.dev_recent_push_batches()->'batches'->0 @> '{"done":3,"queued":2,"wasted":0}')
    or not (public.dev_recent_ingest_runs()->'runs'->0 @> '{"queued":2,"wasted":0}') then
    raise exception 'Incorrect synthetic exclusion or request precedence';
  end if;
end
$$;
reset role;
update private.chrome_push_inbox set raw_text = 'clean' where external_id = 'recent-4';
update private.chrome_push_inbox set canonical_url = 'https://example.invalid' where external_id = 'recent-1';
do $$
begin
  if not (public.dev_recent_push_batches()->'batches'->0 @> '{"done":3,"queued":1}') then
    raise exception 'Synthetic exclusion stale after edits';
  end if;
end
$$;
set local role authenticated;
set local request.jwt.claim.sub = 'a1230000-0000-4000-8000-000000000002';
do $$
begin
  begin
    perform public.dev_recent_push_batches();
    raise exception 'Non-dev accessed batches';
  exception when sqlstate '42501' then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
  begin
    perform public.dev_recent_ingest_runs();
    raise exception 'Non-dev accessed runs';
  exception when sqlstate '42501' then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
end
$$;
rollback;
