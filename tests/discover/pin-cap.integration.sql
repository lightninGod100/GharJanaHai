-- Run against the verified hosted dev project after the migration and demo seed.
-- Temporary fixture writes are in one transaction and are always rolled back.
begin;

insert into private.properties (id, locality_id, title, point, precision, is_public, is_demo)
select
  pg_catalog.md5('slice1-pin-cap:' || number)::uuid,
  '30000000-0000-4000-8000-000000000001',
  'Slice 1 temporary cap test ' || number,
  extensions.st_setsrid(extensions.st_makepoint(73.731, 18.651), 4326),
  'approx_area', true, false
from pg_catalog.generate_series(1, 2001) as number;

-- Exercise real RPC role grants, viewport filtering, result cap and independent card cursor.
set local role anon;
do $$
declare
  query jsonb := '{"extent":[73.73,18.65,73.732,18.652],"category":"pg"}';
  result jsonb;
begin
  result := public.discover(query);
  if jsonb_array_length(result->'pins') <> 2000 or result->>'pins_truncated' <> 'true'
     or jsonb_array_length(result->'cards') <> 50 or result->'next_cursor' = 'null'::jsonb then
    raise exception 'Expected bounded pin set, truncation and independent card pagination';
  end if;
  if jsonb_array_length(public.discover(query || jsonb_build_object('cursor', result->'next_cursor'))->'cards') <> 50 then
    raise exception 'Expected a second page independent of map pin cap';
  end if;
end
$$;

reset role;
delete from private.properties where id = pg_catalog.md5('slice1-pin-cap:2001')::uuid;
set local role anon;
do $$
declare
  result jsonb := public.discover('{"extent":[73.73,18.65,73.732,18.652],"category":"pg"}');
begin
  if jsonb_array_length(result->'pins') <> 2000 or result->>'pins_truncated' <> 'false' then
    raise exception 'Exactly 2,000 pins should fit without truncation';
  end if;
end
$$;

rollback;
