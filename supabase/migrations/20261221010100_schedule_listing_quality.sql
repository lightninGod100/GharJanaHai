create function private.trigger_live_listing_checks()
returns bigint language plpgsql security definer set search_path = '' as $$
declare endpoint text; invocation_secret text;
begin
  select rtrim(decrypted_secret,'/') into endpoint from vault.decrypted_secrets where name='ingest_poll_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name='ingest_poll_secret';
  if endpoint is null or invocation_secret is null then return null; end if;
  if endpoint !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128
  then raise exception 'Configure the listing review invocation'; end if;
  if endpoint not like '%/ingest-poll' then endpoint:=endpoint || '/functions/v1/ingest-poll'; end if;
  return net.http_post(url:=endpoint, body:='{"action":"scan_live_listings"}'::jsonb, timeout_milliseconds:=120000,
    headers:=jsonb_build_object('Content-Type','application/json','x-ingest-secret',invocation_secret));
end
$$;

revoke all on function private.trigger_live_listing_checks() from public,anon,authenticated,service_role;
grant execute on function private.trigger_live_listing_checks() to postgres;

-- Each listing is due once a day. Small batches cover the catalog starting at 10:30 IST.
select cron.schedule('gharjanahai-live-listing-quality','*/2 5 * * *','select private.trigger_live_listing_checks()');
