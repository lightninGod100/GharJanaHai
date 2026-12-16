create function public.listings_needing_photos(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path = '' as $$
  with candidates as (
    select l.id, l.posted_at, cp.source_url,
      case
        when cp.source_url ~* 'nobroker\.in' then 'nobroker'
        when cp.source_url ~* 'magicbricks\.com' then 'magicbricks'
        when cp.source_url ~* 't\.me/' then 'telegram'
        when cp.source_url ~* 'flatmate\.in' then 'flatmate'
      end as source_origin
    from private.listings l
    join private.contact_paths cp on cp.listing_id = l.id and cp.source_url is not null
    where l.state = 'published' and not l.is_demo
      and (l.expires_at is null or l.expires_at > now())
      and not exists (select 1 from private.room_photos p where p.listing_id = l.id)
  ), batch as (
    select distinct on (id) id, posted_at, source_url, source_origin
    from candidates where source_origin is not null
    order by id, source_url
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'source_url', source_url, 'source_origin', source_origin)
    order by posted_at desc, id
  ), '[]'::jsonb)
  from (
    select * from batch order by posted_at desc, id
    limit least(greatest(coalesce(p_limit, 12), 1), 30)
  ) limited;
$$;

create function public.record_photo_rejection(
  p_listing uuid, p_source_origin text, p_status text, p_source_image_url text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
begin
  if p_status is null or p_status not in ('flagged_nsfw','rejected_quality')
    or p_source_origin is null or p_source_origin not in ('telegram','magicbricks','flatmate','nobroker','reddit','facebook')
  then raise exception using errcode = '22023', message = 'Invalid photo rejection'; end if;

  insert into private.room_photos (
    id, listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    reserved_until, cleaned_at, source_origin, quality_score, moderation_status, source_image_url
  ) values (
    new_id, p_listing, null, 'withdrawn', 'rejected/' || new_id || '/t', 'rejected/' || new_id || '/d',
    repeat('0', 64), repeat('0', 64), now(), now(), p_source_origin, 1, p_status, p_source_image_url
  );
  return true;
end
$$;

revoke all on function public.listings_needing_photos(integer),
  public.record_photo_rejection(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.listings_needing_photos(integer),
  public.record_photo_rejection(uuid,text,text,text) to service_role;

create function private.trigger_enrich_photos()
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
  return net.http_post(
    url := regexp_replace(poll_url, '/functions/v1/ingest-poll$', '') || '/functions/v1/enrich-photos',
    body := '{}'::jsonb, timeout_milliseconds := 120000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end
$$;

alter function private.trigger_enrich_photos() owner to postgres;
revoke execute on function private.trigger_enrich_photos() from public, anon, authenticated, service_role;
grant execute on function private.trigger_enrich_photos() to postgres;

select cron.schedule('gharjanahai-enrich-photos', '15 * * * *', 'select private.trigger_enrich_photos()');
