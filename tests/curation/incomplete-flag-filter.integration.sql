\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email) values
  ('ba000000-0000-4000-8000-000000000011', 'curation-issue-reviewer@example.com'),
  ('ba000000-0000-4000-8000-000000000012', 'curation-issue-viewer@example.com');
insert into private.curator_roles values ('ba000000-0000-4000-8000-000000000011');

insert into private.ingest_sources (kind, handle, label, city_id)
select 'reddit_api', 'curation_issue_' || slug, name || ' issue fixture', id
from private.cities where slug in ('pune', 'bengaluru');

insert into private.ingest_items (source_id, external_id, stage, raw_text, flags, extraction)
select source.id, fixture.label, 'failed', fixture.label, fixture.flags,
  jsonb_build_object('title', fixture.label)
from (values
  ('pune', 'Unmatched and broker', array['locality_unmatched', 'broker']),
  ('pune', 'Unmatched only', array['locality_unmatched', 'locality_unmatched']),
  ('pune', 'Extraction issue only', array['extraction_unusable']),
  ('pune', '[Test] Broker fixture', array['broker']),
  ('bengaluru', 'Bengaluru extraction issue', array['extraction_unusable'])
) fixture(city, label, flags)
join private.ingest_sources source on source.handle = 'curation_issue_' || fixture.city;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"ba000000-0000-4000-8000-000000000011"}', true);
do $test$
declare
  unfiltered jsonb := public.curator_incomplete_ingest(false, 'pune');
  filtered jsonb;
  scoped jsonb;
  flags jsonb := '[{"flag":"locality_unmatched","count":2},{"flag":"broker","count":1},{"flag":"extraction_unusable","count":1}]';
begin
  if unfiltered->'available_flags' is distinct from flags
    or unfiltered->'filtered_total' is distinct from '3'::jsonb
    or jsonb_array_length(unfiltered->'items') is distinct from 3
    or public.curator_incomplete_ingest(false, 'pune', '') is distinct from unfiltered
    or public.curator_incomplete_ingest(false, 'pune', null) is distinct from unfiltered
    or public.curator_incomplete_ingest() is distinct from public.curator_incomplete_ingest(false, null)->'items'
    or public.curator_incomplete_ingest(false) is distinct from public.curator_incomplete_ingest()
  then raise exception 'Unfiltered response, sorted facets or legacy calls differ: %', unfiltered;
  end if;

  filtered := public.curator_incomplete_ingest(false, 'pune', 'broker');
  if filtered->'filtered_total' is distinct from '1'::jsonb
    or jsonb_array_length(filtered->'items') is distinct from 1
    or filtered#>>'{items,0,excerpt}' is distinct from 'Unmatched and broker'
    or filtered->'available_flags' is distinct from flags
    or filtered->'available_cities' is distinct from unfiltered->'available_cities'
  then raise exception 'Issue filter changed sibling counts or returned the wrong rows: %', filtered;
  end if;

  scoped := public.curator_incomplete_ingest(true, 'pune', 'broker');
  if scoped->'filtered_total' is distinct from '2'::jsonb
    or scoped->'available_flags' is distinct from
      '[{"flag":"broker","count":2},{"flag":"locality_unmatched","count":2},{"flag":"extraction_unusable","count":1}]'::jsonb
    or not (scoped->'items' @> '[{"excerpt":"[Test] Broker fixture","is_test":true}]')
  then raise exception 'Show test data did not affect results and counts: %', scoped;
  end if;

  scoped := public.curator_incomplete_ingest(false, 'bengaluru', 'broker');
  if scoped->'filtered_total' is distinct from '0'::jsonb
    or scoped->'items' is distinct from '[]'::jsonb
    or scoped->'available_flags' is distinct from '[{"flag":"extraction_unusable","count":1}]'::jsonb
    or public.curator_incomplete_ingest(false, 'missing')->'available_flags' is distinct from '[]'::jsonb
  then raise exception 'City scope or zero-match behavior is incorrect: %', scoped;
  end if;
end
$test$;

select set_config('request.jwt.claims', '{"sub":"ba000000-0000-4000-8000-000000000012"}', true);
do $test$
begin
  perform public.curator_incomplete_ingest(false, 'pune', 'broker');
  raise exception 'A non-curator could read incomplete items';
exception when insufficient_privilege then null;
end
$test$;

reset role;
do $test$
declare
  signature regprocedure := 'public.curator_incomplete_ingest(boolean,text,text,text,integer,integer)'::regprocedure;
begin
  if has_function_privilege('anon', signature, 'execute')
    or has_function_privilege('service_role', signature, 'execute')
    or not has_function_privilege('authenticated', signature, 'execute')
    or not exists (select 1 from pg_proc where oid = signature and prosecdef
      and proowner = 'postgres'::regrole and proconfig = array['search_path=""'])
  then raise exception 'Unexpected owner, security settings or grants on %', signature;
  end if;
end
$test$;

rollback;
