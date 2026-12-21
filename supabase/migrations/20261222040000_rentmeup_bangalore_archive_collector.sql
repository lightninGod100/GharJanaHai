create function private.rentmeup_archive_known_ids(p_ids text[])
returns setof text
language sql stable security definer set search_path = ''
as $$
  select external_id from private.rentmeup_archive
  where source = 'rentmeup' and external_id = any(p_ids);
$$;

create function private.rentmeup_archive_upsert(p_rows jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  affected integer;
  seen_at timestamptz := statement_timestamp();
begin
  insert into private.rentmeup_archive as archive (
    source, external_id, city, canonical_url, title, raw_description, rent_inr,
    address, latitude, longitude, posted_at, photo_urls, json_ld, first_seen_at, last_seen_at
  )
  select 'rentmeup', external_id, city, canonical_url, title, raw_description, rent_inr,
    address, latitude, longitude, posted_at, photo_urls, json_ld, seen_at, seen_at
  from jsonb_to_recordset(p_rows) as row(
    external_id text, city text, canonical_url text, title text, raw_description text,
    rent_inr integer, address jsonb, latitude double precision, longitude double precision,
    posted_at timestamptz, photo_urls text[], json_ld jsonb
  )
  on conflict (source, external_id) do update set
    canonical_url = excluded.canonical_url,
    title = excluded.title,
    raw_description = excluded.raw_description,
    rent_inr = excluded.rent_inr,
    address = excluded.address,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    posted_at = excluded.posted_at,
    photo_urls = excluded.photo_urls,
    json_ld = excluded.json_ld,
    last_seen_at = greatest(archive.last_seen_at, excluded.last_seen_at);

  get diagnostics affected = row_count;
  return affected;
end;
$$;

alter function private.rentmeup_archive_known_ids(text[]) owner to postgres;
alter function private.rentmeup_archive_upsert(jsonb) owner to postgres;
revoke all on function private.rentmeup_archive_known_ids(text[]), private.rentmeup_archive_upsert(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.rentmeup_archive_known_ids(text[]), private.rentmeup_archive_upsert(jsonb)
  to service_role;

create function private.trigger_rentmeup_bangalore_archive()
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  endpoint text;
  invocation_secret text;
begin
  select rtrim(decrypted_secret, '/') into endpoint from vault.decrypted_secrets where name = 'ingest_poll_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name = 'ingest_poll_secret';
  if endpoint is null or invocation_secret is null then return null; end if;
  if endpoint !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128 then
    raise exception 'Configure the ingest poll Vault URL and invocation secret';
  end if;
  if endpoint not like '%/ingest-poll' then endpoint := endpoint || '/functions/v1/ingest-poll'; end if;
  return net.http_post(
    url := endpoint,
    body := '{"action":"rentmeup_bangalore_archive"}'::jsonb,
    timeout_milliseconds := 120000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end;
$$;

alter function private.trigger_rentmeup_bangalore_archive() owner to postgres;
revoke all on function private.trigger_rentmeup_bangalore_archive() from public, anon, authenticated, service_role;

select cron.schedule('gharjanahai-rentmeup-bangalore-archive', '0 */6 * * *',
  'select private.trigger_rentmeup_bangalore_archive()');
