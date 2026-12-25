\set ON_ERROR_STOP on
begin;

do $$
declare
  city private.cities := (select c from private.cities c where slug = 'bengaluru');
begin
  if (select count(*) from private.cities) <> 6 or exists (
    select 1
    from private.localities l
    cross join lateral unnest(array_prepend(l.name, l.aliases)) labels(label)
    where private.ingest_normalize_place(label) <> ''
    group by private.ingest_normalize_place(label)
    having count(distinct l.city_id) > 1
  ) then
    raise exception 'Expected six cities with zero normalized cross-city collisions';
  end if;

  if city.id is null or array[
    extensions.st_xmin(city.bounds), extensions.st_ymin(city.bounds),
    extensions.st_xmax(city.bounds), extensions.st_ymax(city.bounds)
  ] is distinct from array[77.33, 12.75, 77.85, 13.30]::double precision[]
  or exists (
    select 1 from unnest(array[
      'Devanahalli', 'Nagasandra', 'Jigani', 'Kannuru', 'Rajanukunte',
      'Gubbalala', 'Bidadi', 'Magadi Road', 'Mandur'
    ]) expected(name)
    where (select count(*) from private.localities l
      where l.city_id = city.id and l.name = expected.name
        and extensions.st_contains(city.bounds, l.representative_point)) <> 1
  ) then
    raise exception 'Expected all nine Bengaluru pins strictly inside the widened bounds';
  end if;

  if exists (
    select 1
    from (values
      ('Marathahalli', array['Martahalli']),
      ('SG Palya', array['Tavarkere', 'Taverekkare']),
      ('Kadubeesanahalli', array['Kadubeesanhalli']),
      ('Thubarahalli', array['Munnekollala']),
      ('Rayasandra', array['Nagnathpura']),
      ('Budigere Cross', array['Budigire Cross']),
      ('Sanjay Nagar', array['RMV Extension Stage 2', 'Stage 2 RMV']),
      ('KR Puram', array['Dooravani Nagar', 'Bennigana Halli', 'Halehalli', 'Kithaganur', 'Old Madras Road']),
      ('CV Raman Nagar', array['Vignan Nagar']),
      ('Koramangala', array['Adgudi']),
      ('Sahakara Nagar', array['Tata Nagar', 'Tatanagar']),
      ('Bellandur', array['Bhoganhalli', 'Devarabisanahalli']),
      ('Kothanur', array['Bhartiya City']),
      ('HSR Layout', array['Hosapalaya']),
      ('Bagalur', array['Aerospace Park', 'Gummanahalli'])
    ) expected(name, aliases)
    cross join lateral unnest(expected.aliases) a(alias)
    cross join lateral (
      select count(*) as matches, min(l.name) as target
      from private.localities l
      cross join lateral unnest(array_prepend(l.name, l.aliases)) labels(label)
      where l.city_id = city.id
        and private.ingest_normalize_place(label) = private.ingest_normalize_place(a.alias)
    ) matched
    where matched.matches <> 1 or matched.target <> expected.name
  ) then
    raise exception 'Expected all 24 aliases to match exactly one intended Bengaluru locality';
  end if;
  raise notice 'Nine Bengaluru pins, 24 aliases and zero normalized collisions across six cities';
end;
$$;

do $$
declare
  budget integer := (select ingest_geocode_limit from private.ai_settings where singleton);
  cap integer := budget::bigint * 2 / 5;
begin
  if budget is null or budget < 2500 then raise exception 'Expected geocode limit of at least 2500'; end if;
  if has_function_privilege('anon', 'public.ingest_reserve_budget(text,integer,boolean)', 'execute')
    or has_function_privilege('authenticated', 'public.ingest_reserve_budget(text,integer,boolean)', 'execute')
    or not has_function_privilege('service_role', 'public.ingest_reserve_budget(text,integer,boolean)', 'execute') then
    raise exception 'Incorrect geocode budget RPC grants';
  end if;

  delete from private.usage_daily where subject = '00000000-0000-4000-8000-000000000001'
    and scope = 'ingest_geocode' and day = private.kolkata_day(now());
  set local role service_role;
  if public.ingest_reserve_budget('ingest_geocode', cap + 1, true) then
    raise exception 'An initial society reservation exceeded the ceiling';
  end if;
  if not public.ingest_reserve_budget('ingest_geocode', cap - 1, true) then
    raise exception 'Society reservation below the ceiling was rejected';
  end if;
  if not public.ingest_reserve_budget('ingest_geocode', 1, true) then
    raise exception 'Final society reservation at the ceiling was rejected';
  end if;
  if public.ingest_reserve_budget('ingest_geocode', 1, true) then
    raise exception 'Society reservation consumed locality capacity';
  end if;
  if not public.ingest_reserve_budget('ingest_geocode', budget - cap) then
    raise exception 'Locality reservation could not use the remaining daily budget';
  end if;
  if public.ingest_reserve_budget('ingest_geocode') then
    raise exception 'Locality reservation exceeded the daily budget';
  end if;
  reset role;
  raise notice 'Society ceiling checked at %, legacy locality reservation reaches %', cap, budget;
end;
$$;

rollback;
