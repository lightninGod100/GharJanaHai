create or replace function public.listings_needing_photos(p_limit integer default 20)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  with candidates as (
    select l.id, loc.city_id, l.posted_at, cp.source_url,
      case
        when cp.source_url ~* '^https://rentmeup\.in/property/details/[1-9][0-9]*/[a-z0-9-]+/?$' then 'rentmeup'
        when cp.source_url ~* '^https://t\.me/' then 'telegram'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nobroker\.in/' then 'nobroker'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nextflat\.in/' then 'nextflat'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*magicbricks\.com/' then 'magicbricks'
      end as source_origin
    from private.listings l
    join private.localities loc on loc.id = l.locality_id
    join private.contact_paths cp on cp.listing_id = l.id and cp.source_url is not null
    where l.state = 'published' and not l.is_demo
      and (l.expires_at is null or l.expires_at > now())
      and not exists (select 1 from private.room_photos p where p.listing_id = l.id)
  ), listings as (
    -- Keep the existing choice of source when a listing has multiple contact URLs.
    select distinct on (id) id, city_id, posted_at, source_url, source_origin
    from candidates where source_origin is not null
    order by id, case source_origin when 'telegram' then 1 when 'nobroker' then 2 when 'nextflat' then 3 else 4 end, source_url
  ), ranked as (
    select *, row_number() over (partition by city_id, source_origin order by posted_at desc, id) as rn
    from listings
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'source_url', source_url, 'source_origin', source_origin)
    order by rn, posted_at desc, id
  ), '[]'::jsonb)
  from (
    select * from ranked order by rn, posted_at desc, id
    limit least(greatest(coalesce(p_limit, 20), 1), 30)
  ) limited;
$function$;
revoke all on function public.listings_needing_photos(integer) from public, anon, authenticated, service_role;
grant execute on function public.listings_needing_photos(integer) to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('gharjanahai-enrich-photos', '*/10 * * * *', 'select private.trigger_enrich_photos()');
  end if;
end;
$$;
