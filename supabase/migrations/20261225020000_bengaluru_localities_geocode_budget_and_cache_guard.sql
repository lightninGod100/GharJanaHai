-- Keep the east edge and any existing wider bounds.
update private.cities
set bounds = extensions.st_makeenvelope(
  least(extensions.st_xmin(bounds), 77.33), least(extensions.st_ymin(bounds), 12.75),
  extensions.st_xmax(bounds), greatest(extensions.st_ymax(bounds), 13.30), 4326
)
where slug = 'bengaluru'
  and (extensions.st_xmin(bounds) > 77.33 or extensions.st_ymin(bounds) > 12.75
    or extensions.st_ymax(bounds) < 13.30);

with city as (
  select id from private.cities where slug = 'bengaluru'
), pins(name, lng, lat) as (values
  ('Devanahalli', 77.71340, 13.24840), -- OpenStreetMap N282777706
  ('Nagasandra', 77.50014, 13.04795), -- N11941173068, metro
  ('Jigani', 77.64009, 12.78439), -- N2417385843, bus stop
  ('Kannuru', 77.65390, 13.09233), -- N338162934
  ('Rajanukunte', 77.56428, 13.17285), -- N2437422045, bus stop
  ('Gubbalala', 77.54168, 12.88566), -- N2257735535
  ('Bidadi', 77.38700, 12.79885), -- N313267749
  ('Magadi Road', 77.55535, 12.97563), -- N6400857560, metro on the corridor
  ('Mandur', 77.73702, 13.08166) -- N1883718496
), alias_seeds(name, aliases) as (values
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
), added_pins as (
  insert into private.localities (city_id, name, representative_point)
  select city.id, pins.name, extensions.st_setsrid(extensions.st_makepoint(pins.lng, pins.lat), 4326)
  from city cross join pins
  on conflict (city_id, name) do nothing
), missing_aliases as (
  select l.id, array_agg(a.alias order by a.position) as aliases
  from city
  join private.localities l on l.city_id = city.id
  join alias_seeds seed on seed.name = l.name
  cross join lateral unnest(seed.aliases) with ordinality a(alias, position)
  where not exists (
    select 1
    from private.localities other
    cross join lateral unnest(array_prepend(other.name, other.aliases)) labels(label)
    where private.ingest_normalize_place(label) = private.ingest_normalize_place(a.alias)
  )
  group by l.id
), added_aliases as (
  update private.localities l
  set aliases = l.aliases || missing.aliases
  from missing_aliases missing
  where l.id = missing.id
), catalog_terms as (
  select name as label from pins
  union all
  select a.alias from alias_seeds cross join lateral unnest(aliases) a(alias)
)
delete from private.locality_resolution_cache cache
using city
where cache.city_id = city.id and (
  (cache.source <> 'miss' and cache.norm_place in ('nandi hills', 'east', 'ring road', 'hosur road'))
  or (cache.source = 'miss' and cache.norm_place in (
    select private.ingest_normalize_place(label) from catalog_terms
  ))
);

update private.ai_settings
set ingest_geocode_limit = greatest(ingest_geocode_limit, 2500)
where singleton and ingest_geocode_limit < 2500;

-- Both callers reserve against the same Kolkata-day row. The conflict update
-- checks the ceiling while holding the row lock, including during concurrent calls.
create or replace function public.ingest_reserve_budget(p_scope text, p_count integer, p_society_pin boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  daily_limit integer;
begin
  if p_scope is null or p_scope not in ('ingest_llm', 'ingest_geocode') or p_count is null or p_count < 1
    or p_society_pin is null or (p_society_pin and p_scope <> 'ingest_geocode') then
    raise exception using errcode = '22023', message = 'Invalid ingest budget reservation';
  end if;

  select case p_scope when 'ingest_llm' then ingest_llm_limit else ingest_geocode_limit end
    into daily_limit from private.ai_settings where singleton;
  if p_society_pin then
    daily_limit := daily_limit::bigint * 2 / 5;
  end if;
  if daily_limit is null or p_count > daily_limit then return false; end if;

  insert into private.usage_daily as usage (scope, subject, day, used)
  values (p_scope, '00000000-0000-4000-8000-000000000001', private.kolkata_day(now()), p_count)
  on conflict (scope, subject, day) do update set used = usage.used + excluded.used
    where usage.used <= daily_limit - excluded.used;
  return found;
end
$$;

create or replace function public.ingest_reserve_budget(p_scope text, p_count integer default 1)
returns boolean language sql security definer set search_path = '' as $$
  select public.ingest_reserve_budget(p_scope, p_count, false);
$$;

alter function public.ingest_reserve_budget(text, integer, boolean) owner to postgres;
alter function public.ingest_reserve_budget(text, integer) owner to postgres;
revoke all on function public.ingest_reserve_budget(text, integer, boolean) from public, anon, authenticated;
grant execute on function public.ingest_reserve_budget(text, integer, boolean) to service_role;
