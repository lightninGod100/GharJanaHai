alter table private.room_photos
  drop constraint if exists room_photos_source_origin_check;

alter table private.room_photos
  add constraint room_photos_source_origin_check
  check (source_origin = any (array[
    'tenant'::text, 'telegram'::text, 'magicbricks'::text,
    'flatmate'::text, 'nobroker'::text, 'reddit'::text,
    'facebook'::text, 'nextflat'::text
  ]));

insert into private.ingest_sources (kind, handle, label, enabled, cadence_minutes, expected_daily, config)
select 'portal_search', 'nextflat_pune', 'NextFlat Pune', true, 60, 40,
  jsonb_build_object(
    'url', 'https://nextflat.in/flats/flats-in-pune',
    'access', 'Public listing on NextFlat'
  )
where not exists (
  select 1 from private.ingest_sources where handle = 'nextflat_pune'
);

create or replace function public.listings_needing_photos(p_limit integer default 12)
returns jsonb
language sql
stable security definer
set search_path to ''
as $function$
  with candidates as (
    select l.id, l.posted_at, cp.source_url,
      case
        when cp.source_url ~* '^https://t\.me/' then 'telegram'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nobroker\.in/' then 'nobroker'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nextflat\.in/' then 'nextflat'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*magicbricks\.com/' then 'magicbricks'
      end as source_origin
    from private.listings l
    join private.contact_paths cp on cp.listing_id = l.id and cp.source_url is not null
    where l.state = 'published' and not l.is_demo
      and (l.expires_at is null or l.expires_at > now())
      and not exists (select 1 from private.room_photos p where p.listing_id = l.id)
  ), batch as (
    select distinct on (id) id, posted_at, source_url, source_origin,
      case source_origin when 'telegram' then 1 when 'nobroker' then 2 when 'nextflat' then 3 else 4 end as priority
    from candidates where source_origin is not null
    order by id, priority, source_url
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', id, 'source_url', source_url, 'source_origin', source_origin)
    order by priority, posted_at desc, id
  ), '[]'::jsonb)
  from (
    select * from batch order by priority, posted_at desc, id
    limit least(greatest(coalesce(p_limit, 12), 1), 30)
  ) limited;
$function$;
