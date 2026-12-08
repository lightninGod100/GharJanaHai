-- Run against the verified hosted dev database after the Slice 3 migration and fixtures.
-- This intentionally rolls back the synthetic replacement version.
begin;
do $$
declare
  fixture_version uuid := gen_random_uuid();
  incomplete_version uuid := gen_random_uuid();
  rows jsonb;
  reference jsonb := '[{"kind":"vacancy","id":"10000000-0000-4000-8000-000000000001"}]';
  destination jsonb := '{"kind":"hub","slug":"eon-it-park"}';
  current_baseline jsonb;
begin
  select jsonb_agg(jsonb_build_object(
    'locality_id', locality.id, 'hub_id', hub.id, 'direction', 'home_to_office',
    'mode', transport.mode, 'seconds', 720, 'distance_m', 1200
  )) into rows
  from private.localities locality
  join private.cities city on city.id = locality.city_id
  join private.hubs hub on hub.city_id = city.id
  cross join (values ('car'), ('motorbike')) transport(mode)
  where city.slug = 'pune' and locality.representative_point is not null;
  if rows is null or jsonb_array_length(rows) < 2 then raise exception 'Missing matrix fixture inputs'; end if;

  perform private.publish_commutes(fixture_version, true, 'synthetic-test', rows);
  perform private.publish_commutes(fixture_version, true, 'synthetic-test', rows);
  if (select count(*) from private.commute_estimates where version_id = fixture_version) <> jsonb_array_length(rows) then
    raise exception 'Replay duplicated or lost rows';
  end if;

  current_baseline := public.commute_context(reference, destination)->'entries'
    ->'vacancy:10000000-0000-4000-8000-000000000001'->'baseline';
  if current_baseline->>'car_seconds' is distinct from '720' then
    raise exception 'Complete version did not become visible as a unit';
  end if;

  begin
    perform private.publish_commutes(incomplete_version, true, 'synthetic-test', rows - 0);
    raise exception 'Incomplete matrix unexpectedly published';
  exception when sqlstate '22023' then
    null;
  end;
  if exists (select 1 from private.commute_versions where id = incomplete_version)
    or (public.commute_context(reference, destination)->'entries'
      ->'vacancy:10000000-0000-4000-8000-000000000001'->'baseline') is distinct from current_baseline
  then
    raise exception 'Incomplete import changed the active matrix or left partial rows';
  end if;

  if has_function_privilege('anon', 'private.publish_commutes(uuid, boolean, text, jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.publish_commutes(uuid, boolean, text, jsonb)', 'EXECUTE')
  then raise exception 'Browser roles can publish matrix data'; end if;
end
$$;
rollback;
