-- Run on a development database. All fixtures are rolled back.
begin;

insert into auth.users (id, email)
values ('f1010000-0000-4000-8000-000000000001', 'homepage-dev@example.invalid'),
  ('f1010000-0000-4000-8000-000000000002', 'homepage-guest@example.invalid');
insert into private.curator_roles (user_id) values ('f1010000-0000-4000-8000-000000000001');

insert into private.cities (id, slug, name, public_enabled)
values ('f1020000-0000-4000-8000-000000000001', 'featured-fixture', 'Featured fixture', true),
  ('f1020000-0000-4000-8000-000000000002', 'other-featured-fixture', 'Other featured fixture', true);
insert into private.localities (id, city_id, name)
select id, id, name from private.cities where slug in ('featured-fixture', 'other-featured-fixture');

insert into private.listings (id, locality_id, title, category, source_kind, point, precision, state, first_seen_at, expires_at)
select ('f1030000-0000-4000-8000-00000000000' || n)::uuid,
  ('f1020000-0000-4000-8000-00000000000' || case when n = 4 then 2 else 1 end)::uuid,
  'Homepage fixture ' || n, 'flat', 'curated',
  extensions.st_setsrid(extensions.st_makepoint(case when n = 4 then 2 else 1 end, 1), 4326),
  'approx_area', 'published', now() - n * interval '1 minute', now() + interval '1 day'
from generate_series(1, 4) as fixture(n);

insert into private.contact_paths (listing_id, kind, source_url, verified_at)
select id, 'source_url', 'https://t.me/homepage_fixture/' || right(id::text, 1), now()
from private.listings where title like 'Homepage fixture %';
insert into private.listing_charges (listing_id, type, state, amount_inr, due)
select id, 'rent', 'amount', 10000, 'monthly'
from private.listings where title like 'Homepage fixture %';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f1010000-0000-4000-8000-000000000002', true);
do $$
begin
  begin
    perform public.dev_set_homepage_featured('f1030000-0000-4000-8000-000000000001', true);
    raise exception 'A regular user could feature a listing';
  exception when insufficient_privilege then null;
  end;
end
$$;

select set_config('request.jwt.claim.sub', 'f1010000-0000-4000-8000-000000000001', true);
do $$
declare
  first_id uuid := 'f1030000-0000-4000-8000-000000000001';
  second_id uuid := 'f1030000-0000-4000-8000-000000000002';
  third_id uuid := 'f1030000-0000-4000-8000-000000000003';
  other_city_id uuid := 'f1030000-0000-4000-8000-000000000004';
  bounds jsonb := '[0.9,0.9,1.1,1.1]';
  baseline jsonb;
  cards jsonb;
  changed jsonb;
  detail jsonb;
begin
  begin
    perform public.dev_set_homepage_featured(gen_random_uuid(), true);
    raise exception 'A missing listing was accepted';
  exception when sqlstate 'PT404' then null;
  end;

  baseline := public.homepage_listings('featured-fixture', bounds, 2);
  if baseline->0->>'id' is distinct from first_id::text or baseline->1->>'id' is distinct from second_id::text then
    raise exception 'Unexpected baseline: %', baseline;
  end if;

  changed := public.dev_set_homepage_featured(third_id, true);
  detail := public.listing_detail(jsonb_build_object('kind', 'vacancy', 'id', third_id));
  if changed->>'id' is distinct from third_id::text or changed->>'homepage_featured_at' is null
    or detail->>'homepage_featured_at' is distinct from changed->>'homepage_featured_at'
    or not ((public.discover(jsonb_build_object('extent', bounds))->'cards') @> jsonb_build_array(changed)) then
    raise exception 'Feature timestamp did not reach catalog and detail';
  end if;

  perform public.dev_set_homepage_featured(other_city_id, true);
  cards := public.homepage_listings('featured-fixture', bounds, 2);
  if cards->0->>'id' is distinct from third_id::text or cards->1 is distinct from baseline->0 then
    raise exception 'Featured prefix or fallback order was incorrect: %', cards;
  end if;
end
$$;

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
begin
  begin
    perform public.dev_set_homepage_featured('f1030000-0000-4000-8000-000000000001', true);
    raise exception 'An anonymous caller could feature a listing';
  exception when insufficient_privilege then null;
  end;

  if public.homepage_listings('featured-fixture', '[0.9,0.9,1.1,1.1]', 2)->0->>'id'
    is distinct from 'f1030000-0000-4000-8000-000000000003' then
    raise exception 'Guest homepage did not show the selected listing first';
  end if;
end
$$;

-- now() is stable within this transaction. Assign distinct earlier selection times
-- to the fixtures that represent selections made in two previous requests.
reset role;
update private.listings set homepage_featured_at = now() - interval '2 minutes'
where id = 'f1030000-0000-4000-8000-000000000003';
update private.listings set homepage_featured_at = now() - interval '1 minute'
where id = 'f1030000-0000-4000-8000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f1010000-0000-4000-8000-000000000001', true);
do $$
declare
  first_id uuid := 'f1030000-0000-4000-8000-000000000001';
  second_id uuid := 'f1030000-0000-4000-8000-000000000002';
  third_id uuid := 'f1030000-0000-4000-8000-000000000003';
  bounds jsonb := '[0.9,0.9,1.1,1.1]';
  cards jsonb;
begin
  perform public.dev_set_homepage_featured(second_id, true);
  cards := public.homepage_listings('featured-fixture', bounds, 2);
  if jsonb_array_length(cards) <> 2 or cards->0->>'id' is distinct from second_id::text
    or cards->1->>'id' is distinct from first_id::text then
    raise exception 'Latest selections did not win: %', cards;
  end if;

  perform public.dev_set_homepage_featured(first_id, false);
  perform public.dev_set_homepage_featured(second_id, false);
  if public.dev_set_homepage_featured(third_id, false)->'homepage_featured_at' is distinct from 'null'::jsonb then
    raise exception 'Unfeature did not clear the timestamp';
  end if;
  cards := public.homepage_listings('featured-fixture', bounds, 2);
  if cards->0->>'id' is distinct from first_id::text or cards->1->>'id' is distinct from second_id::text then
    raise exception 'Unfeature did not restore normal ordering: %', cards;
  end if;
end
$$;
rollback;
