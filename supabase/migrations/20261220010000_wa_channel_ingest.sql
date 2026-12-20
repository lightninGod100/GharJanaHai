create or replace function private.usable_post_url(p_url text)
returns boolean
language sql
immutable
set search_path to ''
as $function$
 select coalesce(p_url~*'(?x)^https://(
   (www\.)?facebook\.com/(groups/[a-z0-9._-]+/|[a-z0-9._-]+/)?(posts|permalink)/[0-9]+
   | (www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?
   | t\.me/(?![sc]/)[a-z0-9_]+/[0-9]+
   | (www\.)?flatmate\.in/(?!flats-for-rent-in-pune/?$)(
       (flat|flatmate|room|pg|listing|detail|property)[^[:space:]?#]* | [^[:space:]?#]+/[0-9]+
     )
   | (www\.)?nobroker\.in/property/[^[:space:]?#]+/detail
   | (www\.)?magicbricks\.com/propertyDetails/[^[:space:]?#]+
   | (www\.)?nextflat\.in/(listing|flats)/[a-z0-9_-]+
   | (www\.)?whatsapp\.com/channel/[a-z0-9_-]+(/[0-9]+)?
   | (www\.)?zolostays\.com/[^[:space:]?#]{4,}
   | (www\.)?stanzaliving\.com/[^[:space:]?#]{4,}
 )/?$',false)
$function$;

alter table private.room_photos
  drop constraint if exists room_photos_source_origin_check;

alter table private.room_photos
  add constraint room_photos_source_origin_check
  check (source_origin = any (array[
    'tenant'::text, 'telegram'::text, 'magicbricks'::text,
    'flatmate'::text, 'nobroker'::text, 'reddit'::text,
    'facebook'::text, 'nextflat'::text, 'wa_channel'::text
  ]));

insert into private.ingest_sources (kind, handle, label, enabled, cadence_minutes, expected_daily)
select 'wa_export', 'wa_channel_pune', 'Channel sync (Pune)', false, 1440, 20
where not exists (
  select 1 from private.ingest_sources where handle = 'wa_channel_pune'
);

create or replace function public.ingest_check_item(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text,
  p_phone_hashes text[]
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  existing_id uuid;
  reason text;
  url_key text := lower(rtrim(p_canonical_url, '/'));
  recent timestamptz := now() - interval '21 days';
  phone_clusters integer;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id;
  if found then reason := 'external_id'; end if;

  -- A channel URL without a post ID is shared by distinct posts.
  if reason is null and url_key is not null
    and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
    select i.id into existing_id from private.ingest_items i
      where i.canonical_url is not null and lower(rtrim(i.canonical_url, '/')) = url_key
      order by i.seen_at, i.id limit 1;
    if not found then
      select v.id into existing_id from private.visible_vacancies v
        where lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
    end if;
    if found then reason := 'canonical_url'; end if;
  end if;

  if reason is null and p_text_hash is not null then
    select i.id into existing_id from private.ingest_items i
      where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage <> 'duplicate'
      order by i.seen_at, i.id limit 1;
    if found then reason := 'text_hash'; end if;
  end if;

  if reason is null and length(p_norm_text) >= 40 then
    select i.id into existing_id from private.ingest_items i
      where i.seen_at >= recent and i.stage <> 'duplicate'
        and extensions.similarity(i.norm_text, p_norm_text) >= 0.85
      order by extensions.similarity(i.norm_text, p_norm_text) desc, i.seen_at, i.id limit 1;
    if found then reason := 'similar_text'; end if;
  end if;

  select count(*) into phone_clusters
  from private.ingest_clusters c
  join (
    select id from private.ingest_clusters where primary_phone_hash = any(p_phone_hashes)
    union
    select cluster_id from private.ingest_items where phone_hashes && p_phone_hashes and cluster_id is not null
  ) matches on matches.id = c.id
  where c.last_posted_at >= now() - interval '30 days';
  return jsonb_build_object(
    'duplicate', reason is not null, 'reason', reason, 'existing_id', existing_id, 'phone_clusters_30d', phone_clusters
  );
end
$$;

-- A separate overload attaches the gallery atomically and preserves the existing single-photo API.
create function public.attach_ingested_photo(
  p_listing uuid, p_canonical_url text, p_source_origin text, p_photos jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_source_origin is distinct from 'wa_channel'
    or coalesce(p_canonical_url, '') !~ '^https://whatsapp\.com/channel/[A-Za-z0-9_-]+/[0-9]+$'
    or jsonb_typeof(p_photos) is distinct from 'array'
  then raise exception using errcode = '22023', message = 'Invalid channel gallery'; end if;
  if jsonb_array_length(p_photos) not between 1 and 3 then
    raise exception using errcode = '22023', message = 'Invalid channel gallery size';
  end if;

  perform 1 from private.listings l
  join private.localities loc on loc.id = l.locality_id
  join private.cities c on c.id = loc.city_id and c.slug = 'pune'
  where l.id = p_listing and l.state = 'published' and not l.is_demo
    and (l.expires_at is null or l.expires_at > now())
    and exists (
      select 1 from private.contact_paths cp where cp.listing_id = l.id
        and regexp_replace(rtrim(cp.source_url, '/'), '^https://www\.', 'https://') = p_canonical_url
    )
  for update of l;
  if not found or exists (
    select 1 from private.room_photos where listing_id = p_listing and state = 'attached'
  ) then return jsonb_build_object('attached', false); end if;

  if exists (
    select 1 from jsonb_array_elements(p_photos) as photo
    where coalesce(photo->>'hash', '') !~ '^[a-f0-9]{64}$'
      or coalesce(photo->>'path', '') !~ ('^' || p_listing || '/[a-f0-9-]{36}$')
      or coalesce(photo->>'ext', '') not in ('.jpg', '.webp')
  ) then raise exception using errcode = '22023', message = 'Invalid channel photo keys'; end if;

  insert into private.room_photos (
    listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    source_origin, quality_score, moderation_status, source_image_url, position
  )
  select p_listing, null, 'attached',
    (photo->>'path') || '/thumb-' || (photo->>'hash') || (photo->>'ext'),
    (photo->>'path') || '/detail-' || (photo->>'hash') || (photo->>'ext'),
    photo->>'hash', photo->>'hash', p_source_origin, 3, 'approved', p_canonical_url, (ord - 1)::smallint
  from jsonb_array_elements(p_photos) with ordinality as photos(photo, ord);

  return jsonb_build_object('attached', true);
end
$$;

revoke all on function public.attach_ingested_photo(uuid,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_ingested_photo(uuid,text,text,jsonb) to service_role;
