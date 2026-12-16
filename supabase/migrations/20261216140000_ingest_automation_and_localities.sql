-- Run the scheduled poll as postgres so Vault can decrypt the invocation secret.
create or replace function private.trigger_ingest_poll()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  poll_url text;
  invocation_secret text;
begin
  select rtrim(decrypted_secret, '/') into poll_url from vault.decrypted_secrets where name = 'ingest_poll_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name = 'ingest_poll_secret';
  if poll_url is null or invocation_secret is null then return null; end if;
  if poll_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128 then
    raise exception 'Configure the ingest poll Vault URL and invocation secret';
  end if;
  if poll_url not like '%/ingest-poll' then poll_url := poll_url || '/functions/v1/ingest-poll'; end if;
  return net.http_post(
    url := poll_url, body := '{}'::jsonb, timeout_milliseconds := 140000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end
$$;

alter function private.trigger_ingest_poll() owner to postgres;
revoke execute on function private.trigger_ingest_poll() from public, anon, authenticated, service_role;
grant execute on function private.trigger_ingest_poll() to postgres;

-- Approximate locality centers. PostGIS takes longitude first.
insert into private.localities (city_id, name, representative_point)
select c.id, l.name, extensions.st_setsrid(extensions.st_makepoint(l.longitude, l.latitude), 4326)
from private.cities c
cross join (values
  ('Shivajinagar', 73.8475, 18.5308),
  ('Deccan Gymkhana', 73.8415, 18.5158),
  ('Narayan Peth', 73.8490, 18.5155),
  ('Shaniwar Peth', 73.8520, 18.5196),
  ('Shukrawar Peth', 73.8567, 18.5110),
  ('Rasta Peth', 73.8665, 18.5210),
  ('Guruwar Peth', 73.8602, 18.5082),
  ('Gultekadi', 73.8685, 18.4945),
  ('Parvati', 73.8465, 18.4960),
  ('Pimpri-Chinchwad', 73.7997, 18.6298),
  ('Tathawade', 73.7480, 18.6225),
  ('Ravet', 73.7440, 18.6470),
  ('Pashan', 73.7920, 18.5415),
  ('Charholi Budruk', 73.9080, 18.6275),
  ('Lohegaon', 73.9270, 18.5985),
  ('Vishrantwadi', 73.8780, 18.5710),
  ('Mahalunge', 73.7485, 18.5675),
  ('Kalyani Nagar', 73.9033, 18.5482),
  ('Yerwada', 73.8890, 18.5529),
  ('Kondhwa', 73.8905, 18.4695),
  ('Undri', 73.9120, 18.4565),
  ('Wanowrie', 73.9010, 18.4885),
  ('Swargate', 73.8588, 18.5018),
  ('Bibwewadi', 73.8655, 18.4730),
  ('Sinhagad Road', 73.8220, 18.4770),
  ('Katraj', 73.8580, 18.4529),
  ('Mundhwa', 73.9300, 18.5320),
  ('Bopodi', 73.8350, 18.5670)
) l(name, longitude, latitude)
where c.slug = 'pune'
on conflict (city_id, name) do nothing;

insert into private.ingest_sources (kind, handle, label, config, enabled, cadence_minutes, expected_daily)
values
  ('tg_channel', 'pune_rooms_rental', 'Pune Rooms Rental (Telegram)',
   jsonb_build_object('channel', 'pune_rooms_rental', 'access', 'Public Telegram channel'), true, 30, 15),
  ('tg_channel', 'pune_pg_flats', 'Pune PG & Flats (Telegram)',
   jsonb_build_object('channel', 'pune_pg_flats', 'access', 'Public Telegram channel'), true, 30, 15),
  ('portal_search', 'flatmate_pg_pune', 'FlatMate.in Pune PGs',
   jsonb_build_object('url', 'https://www.flatmate.in/pg-in-pune', 'access', 'Login required on FlatMate.in'), true, 360, 20),
  ('portal_search', 'nobroker_pg_pune', 'NoBroker Pune PGs',
   jsonb_build_object('url', 'https://www.nobroker.in/pg-in-pune_pune', 'access', 'Login required on NoBroker'), true, 360, 20),
  ('portal_search', 'magicbricks_pune', 'MagicBricks Pune Rentals',
   jsonb_build_object(
     'url', 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune',
     'access', 'Public listing on MagicBricks'
   ), true, 360, 20)
on conflict (kind, handle) do nothing;
