\set ON_ERROR_STOP on
begin;

insert into private.search_buddies (
  id, city_slug, seeker_mode, display_name, role_blurb, preferred_areas,
  budget_min_inr, budget_max_inr, move_in, gender, is_demo, created_at, expires_at, state
)
select ('bad10000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  case when n = 7 then 'mumbai' else 'pune' end,
  case when n = 6 then 'room_seeker' else 'team_up' end,
  'Pagination fixture ' || n, 'House hunting', array['Other area', area],
  min_budget, max_budget, 'Flexible',
  (case when n = 5 then 'male' else 'female' end)::private.gender,
  true, now() - age * interval '1 day',
  now() + case when n = 8 then interval '-1 day' else interval '1 day' end,
  case when n = 9 then 'closed' else 'active' end
from (values
  (1, 'Near PgFixture%_\West', 11000, null, 2),
  (2, 'Near PgFixture%_\West', 9000, 11000, 2),
  (3, 'Near PgFixture%_\West', 16000, null, 3),
  (4, 'Near PgFixture%_\West', null, null, 0),
  (5, 'Near PgFixture%_\West', 8000, null, 1),
  (6, 'Near PgFixture%_\West', 8000, null, 1),
  (7, 'Near PgFixture%_\West', 8000, null, 1),
  (8, 'Near PgFixture%_\West', 8000, null, 1),
  (9, 'Near PgFixture%_\West', 8000, null, 1),
  (10, 'Near PgFixtureXYWest', 8000, null, 1),
  (11, 'Near PgFixture%_\West', null, null, 1)
) f(n, area, min_budget, max_budget, age);

set local role anon;
do $$
declare
  criteria jsonb := jsonb_build_object('area', 'pgfixture%_\west');
  query jsonb;
  first_page jsonb;
  second_page jsonb;
  third_page jsonb;
  ordering record;
  names text[];
begin
  assert (public.list_search_buddies_page(criteria)->>'total')::int = 8, 'literal case-insensitive area, active and unexpired';
  criteria := criteria || '{"city":"pune"}';
  assert (public.list_search_buddies_page(criteria)->>'total')::int = 7, 'city';
  criteria := criteria || '{"mode":"team_up"}';
  assert (public.list_search_buddies_page(criteria)->>'total')::int = 6, 'mode';
  criteria := criteria || '{"gender":"female"}';
  assert (public.list_search_buddies_page(criteria)->>'total')::int = 5, 'gender';
  assert (public.list_search_buddies_page(criteria || '{"max_budget":11000}')->>'total')::int = 2, 'max budget uses upper bound and excludes unknown';
  assert (public.list_search_buddies_page(criteria || '{"max_budget":10000}')->>'total')::int = 0, 'lower bound alone does not qualify';

  for ordering in select * from (values
    ('newest', array[4,11,2,1,3]),
    ('budget-asc', array[2,1,3,4,11]),
    ('budget-desc', array[3,2,1,4,11])
  ) s(sort, expected) loop
    query := criteria || jsonb_build_object('sort', ordering.sort, 'page_size', 2);
    first_page := public.list_search_buddies_page(query);
    second_page := public.list_search_buddies_page(query || jsonb_build_object('cursor', first_page->'next_cursor'));
    third_page := public.list_search_buddies_page(query || jsonb_build_object('cursor', second_page->'next_cursor'));
    assert (first_page->>'total')::int = 5;
    assert (second_page->>'total')::int = 5;
    assert jsonb_array_length(first_page->'items') = 2;
    assert jsonb_array_length(second_page->'items') = 2;
    assert third_page->'next_cursor' = 'null'::jsonb;
    select array_agg(item->>'display_name' order by pos) into names
    from jsonb_array_elements((first_page->'items') || (second_page->'items') || (third_page->'items'))
      with ordinality as rows(item, pos);
    assert names = array(select 'Pagination fixture ' || n from unnest(ordering.expected) n), ordering.sort;

    begin
      perform public.list_search_buddies_page(query || jsonb_build_object('gender', 'male', 'cursor', first_page->'next_cursor'));
      raise exception 'accepted a cursor from another filter scope';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.list_search_buddies_page(query || '{"page_size":49}');
    raise exception 'accepted an invalid page size';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.list_search_buddies_page(query || jsonb_build_object('cursor', (first_page->'next_cursor') - 'id'));
    raise exception 'accepted an incomplete cursor';
  exception when invalid_parameter_value then null;
  end;
end
$$;
reset role;
rollback;
