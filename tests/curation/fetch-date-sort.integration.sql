\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email)
values ('ba000000-0000-4000-8000-000000000021', 'curation-fetch-reviewer@example.com');
insert into private.curator_roles values ('ba000000-0000-4000-8000-000000000021');

insert into private.ingest_sources (kind, handle, label, city_id)
select 'reddit_api', 'curation_fetch_' || slug, name || ' fetch fixture', id
from private.cities where slug in ('pune', 'bengaluru');

insert into private.ingest_items (id, source_id, external_id, stage, seen_at, raw_text, flags)
select ('fc000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, source.id, n::text,
  fixture.stage, fixture.seen_at::timestamptz, 'Fetch fixture ' || n, fixture.flags
from (values
  (1, 'pune', 'queued', '2026-12-23 06:10Z', array[]::text[]),
  (2, 'pune', 'failed', '2026-12-24 06:10Z', array['broker']),
  (3, 'pune', 'failed', '2026-12-25 06:10Z', array['broker']),
  (4, 'pune', 'failed', '2026-12-25 06:10Z', array['locality_unmatched']),
  (5, 'bengaluru', 'failed', '2026-12-23 06:10Z', array['locality_unmatched'])
) fixture(n, city, stage, seen_at, flags)
join private.ingest_sources source on source.handle = 'curation_fetch_' || fixture.city;

insert into private.share_requests (id, owner_id, create_key, input_kind, state, preview, created_at, ingest_item_id)
select ('fc000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'ba000000-0000-4000-8000-000000000021', gen_random_uuid(), 'paste', 'pending',
  jsonb_build_object('title', 'Curation fetch sort ' || n, 'category', 'flat', 'charges', '[]'::jsonb),
  fixture.created_at::timestamptz, fixture.ingest_item_id::uuid
from (values
  (11, '2026-12-25 06:10Z', 'fc000000-0000-4000-8000-000000000001'),
  (12, '2026-12-23 06:10Z', null),
  (13, '2026-12-24 06:10Z', null)
) fixture(n, created_at, ingest_item_id);

insert into private.listings (id, locality_id, title, category, source_kind, point, precision)
select ('fc000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, locality.id,
  'Curation fetch report ' || n, 'flat', 'curated',
  extensions.st_setsrid(extensions.st_makepoint(73.94, 18.55), 4326), 'approx_area'
from generate_series(21, 23) n
cross join lateral (
  select l.id from private.localities l join private.cities c on c.id = l.city_id
  where c.slug = 'pune' order by l.id limit 1
) locality;

insert into private.listing_reports (id, listing_id, reporter_id, kind, created_at)
select id, id, 'ba000000-0000-4000-8000-000000000021', 'taken',
  case when title = 'Curation fetch report 21' then '2026-12-24 06:10Z'::timestamptz
    else '2026-12-25 06:10Z'::timestamptz end
from private.listings where title like 'Curation fetch report %';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ba000000-0000-4000-8000-000000000021"}', true);

do $test$
declare
  requested_sort text;
  base_query jsonb := '{"q":"Curation fetch sort"}';
  queue jsonb;
  first_page jsonb;
  second_page jsonb;
  expected_ids text[];
  actual_ids text[];
  incomplete jsonb;
  reports jsonb;
begin
  foreach requested_sort in array array['fetched_desc', 'fetched_asc'] loop
    expected_ids := case requested_sort when 'fetched_desc' then array['13','12','11'] else array['11','12','13'] end;
    queue := public.list_curation_v2(base_query || jsonb_build_object('sort', requested_sort));
    select array_agg(right(item->>'id', 2) order by ord) into actual_ids
    from jsonb_array_elements(queue->'items') with ordinality as entries(item, ord);
    if actual_ids is distinct from expected_ids or exists (
      select from jsonb_array_elements(queue->'items') item
      where (item->>'fetched_at')::timestamptz is distinct from
        case right(item->>'id', 2) when '11' then '2026-12-23 06:10Z'::timestamptz
          else (item->>'created_at')::timestamptz end
        or not item ? 'posted_at'
    ) then raise exception 'Wrong order or fetch timestamp for %: %', requested_sort, queue; end if;

    -- A single-row page makes the ascending cursor's sort_at differ from created_at.
    first_page := public.list_curation_v2(base_query || jsonb_build_object('sort', requested_sort, 'limit', 1));
    second_page := public.list_curation_v2(base_query || jsonb_build_object(
      'sort', requested_sort, 'limit', 2, 'cursor', first_page->'next_cursor'));
    if (first_page->'items') || (second_page->'items') is distinct from queue->'items'
      or first_page->'next_cursor' is distinct from jsonb_build_object(
        'sort_at', first_page#>'{items,0,fetched_at}', 'created_at', first_page#>'{items,0,created_at}',
        'id', first_page#>'{items,0,id}')
      or second_page->'next_cursor' is distinct from 'null'::jsonb
    then raise exception 'Invalid page boundary for %: %, %', requested_sort, first_page, second_page; end if;

    if requested_sort = 'fetched_desc' and second_page is distinct from
      public.list_curation_v2(base_query || jsonb_build_object(
        'limit', 2, 'cursor', (first_page->'next_cursor') - 'sort_at'))
    then raise exception 'Legacy cursor is no longer accepted'; end if;

    first_page := public.list_curation_v2(base_query || jsonb_build_object('sort', requested_sort, 'limit', 2));
    if first_page->'next_cursor' is distinct from jsonb_build_object(
      'sort_at', first_page#>'{items,1,fetched_at}', 'created_at', first_page#>'{items,1,created_at}',
      'id', first_page#>'{items,1,id}')
    then raise exception 'Cursor must use the last row on a multi-row page for %', requested_sort; end if;

    incomplete := public.curator_incomplete_ingest(false, 'pune', null, requested_sort);
    expected_ids := case requested_sort when 'fetched_desc' then array['04','03','02'] else array['02','03','04'] end;
    select array_agg(right(item->>'id', 2) order by ord) into actual_ids
    from jsonb_array_elements(incomplete->'items') with ordinality as entries(item, ord);
    if actual_ids is distinct from expected_ids
      or incomplete->'filtered_total' is distinct from '3'::jsonb
      or incomplete->'available_flags' is distinct from '[{"flag":"broker","count":2},{"flag":"locality_unmatched","count":1}]'::jsonb
      or incomplete->'available_cities' is distinct from '[{"city":"pune","count":3},{"city":"bengaluru","count":1}]'::jsonb
    then raise exception 'Incorrect incomplete order or facets for %: %', requested_sort, incomplete; end if;

    reports := public.dev_listing_report_queue(false, 'pune', requested_sort);
    expected_ids := case requested_sort when 'fetched_desc' then array['23','22','21'] else array['21','22','23'] end;
    select array_agg(right(item->>'id', 2) order by ord) into actual_ids
    from jsonb_array_elements(reports->'items') with ordinality as entries(item, ord);
    if actual_ids is distinct from expected_ids
    then raise exception 'Incorrect report order for %: %', requested_sort, reports; end if;
  end loop;

  if public.curator_incomplete_ingest() is distinct from public.curator_incomplete_ingest(false, null)->'items'
    or public.dev_listing_report_queue() is distinct from public.dev_listing_report_queue(false, null)->'items'
  then raise exception 'Legacy overload differs from default sort'; end if;

  begin
    perform public.list_curation_v2('{"sort":"invalid"}');
    raise exception 'Invalid sort was accepted';
  exception when sqlstate '22023' then
    if sqlerrm <> 'Invalid curation filters' then raise; end if;
  end;
end
$test$;

rollback;
