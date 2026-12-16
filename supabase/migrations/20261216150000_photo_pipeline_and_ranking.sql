alter table private.room_photos alter column owner_id drop not null;
alter table private.room_photos
  add column if not exists source_origin text not null default 'tenant'
    check (source_origin in ('tenant','telegram','magicbricks','flatmate','nobroker','reddit','facebook')),
  add column if not exists quality_score smallint not null default 4 check (quality_score between 1 and 5),
  add column if not exists moderation_status text not null default 'approved'
    check (moderation_status in ('approved','flagged_nsfw','rejected_quality')),
  add column if not exists source_image_url text;

grant select (listing_id,state,thumbnail_key,moderation_status,quality_score)
  on private.room_photos to gjh_catalog_reader;

create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'cost_complete', private.catalog_cost_complete(entry),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at,
    'charges', case when entry.kind = 'vacancy' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', c.type, 'amount_inr', c.amount_inr, 'state', c.state, 'due', c.due,
        'multiplier_months', c.multiplier_months, 'multiplier_basis', c.multiplier_basis,
        'first_payment_at_signing', c.first_payment_at_signing
      ) order by c.type, c.due, c.id)
      from private.listing_charges as c where c.listing_id = entry.id
    ), '[]') else '[]'::jsonb end,
    'thumbnail_key', case when entry.kind = 'vacancy' then (
      select p.thumbnail_key from private.room_photos p where p.listing_id = entry.id and p.state = 'attached' and p.moderation_status = 'approved'
    ) end
)
$$;

create or replace function public.listing_photos(p_ids uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(p.listing_id::text,jsonb_build_object('thumbnail_key',p.thumbnail_key,'detail_key',p.detail_key)),'{}')
 from private.room_photos p join private.visible_vacancies v on v.id=p.listing_id
 where p.state='attached' and p.moderation_status='approved' and cardinality(p_ids)<=250 and p.listing_id=any(p_ids)
$$;

grant execute on function public.listing_photos(uuid[]) to anon, authenticated;

create function public.attach_ingested_photo(
  p_listing uuid, p_thumbnail_key text, p_detail_key text, p_thumbnail_hash text,
  p_detail_hash text, p_source_origin text, p_quality_score smallint, p_source_image_url text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  perform 1 from private.listings where id = p_listing and state = 'published' for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Published listing required';
  end if;
  if p_quality_score is null or p_quality_score not between 1 and 5
    or coalesce(p_thumbnail_hash,'') !~ '^[0-9a-f]{64}$'
    or coalesce(p_detail_hash,'') !~ '^[0-9a-f]{64}$'
  then raise exception using errcode = '22023', message = 'Invalid photo quality or hashes'; end if;

  update private.room_photos set state = 'withdrawn', reserved_until = now()
  where listing_id = p_listing and state = 'attached';
  insert into private.room_photos(
    listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    source_origin, quality_score, moderation_status, source_image_url
  ) values (
    p_listing, null, 'attached', p_thumbnail_key, p_detail_key, p_thumbnail_hash, p_detail_hash,
    p_source_origin, p_quality_score, 'approved', p_source_image_url
  ) returning id into new_id;
  return jsonb_build_object('id', new_id, 'attached', true);
end
$$;

create function public.claim_expired_photo_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  batch jsonb;
  lease uuid := gen_random_uuid();
begin
  update private.room_photos p set state = 'withdrawn', reserved_until = now()
  where p.state = 'attached' and not exists (
    select 1 from private.listings l
    where l.id = p.listing_id and l.state = 'published'
      and (l.expires_at is null or l.expires_at > now())
  );

  with candidates as (
    select id from private.room_photos
    where state = 'withdrawn' and cleaned_at is null and reserved_until <= now()
      and (cleanup_until is null or cleanup_until <= now())
    order by reserved_until, id limit 20 for update skip locked
  ), pending as (
    update private.room_photos p set cleanup_lease = lease, cleanup_until = now() + interval '12 seconds'
    from candidates c where p.id = c.id returning p.thumbnail_key, p.detail_key
  )
  select coalesce(jsonb_agg(jsonb_build_array(thumbnail_key, detail_key)), '[]') into batch from pending;
  return jsonb_build_object('lease', lease, 'batch', batch);
end
$$;

create function public.finish_expired_photo_cleanup(p_lease uuid, p_success boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update private.room_photos set cleanup_lease = null, cleanup_until = null,
    cleaned_at = case when p_success then now() end
  where cleanup_lease = p_lease and state = 'withdrawn';
  return found;
end
$$;

revoke all on function public.attach_ingested_photo(uuid,text,text,text,text,text,smallint,text),
  public.claim_expired_photo_cleanup(), public.finish_expired_photo_cleanup(uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_ingested_photo(uuid,text,text,text,text,text,smallint,text),
  public.claim_expired_photo_cleanup(), public.finish_expired_photo_cleanup(uuid,boolean)
  to service_role;

create or replace function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  bounds jsonb := p_query->'extent';
  filters jsonb := coalesce(p_query->'filters', '{}'::jsonb);
  requested_category private.catalog_category := (p_query->>'category')::private.catalog_category;
  batch_size integer := coalesce((p_query->>'page_size')::integer, 50);
  cursor_value jsonb := nullif(p_query->'cursor', 'null'::jsonb);
  cursor_at timestamptz;
  cursor_key text;
  cursor_has_photo boolean;
  scope jsonb;
  west float8;
  south float8;
  east float8;
  north float8;
  viewport extensions.geometry;
  result jsonb;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['extent', 'filters', 'category', 'page_size', 'cursor']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'move_in_by' then (f.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(f.value) <> 'string'
      else jsonb_typeof(f.value) <> 'string'
    end
  ) or coalesce((filters->>'min_rent')::integer < 0, false)
    or coalesce((filters->>'min_rent')::integer > (filters->>'max_rent')::integer, false)
  then raise exception using errcode = '22023', message = 'Invalid catalog filter value'; end if;

  west := (bounds->>0)::float8;
  south := (bounds->>1)::float8;
  east := (bounds->>2)::float8;
  north := (bounds->>3)::float8;
  if not (west >= -180 and east <= 180 and south >= -90 and north <= 90
    and east > west and north > south and east - west <= 1 and north - south <= 1)
  then raise exception using errcode = '22023', message = 'Viewport exceeds catalog bounds'; end if;
  viewport := extensions.st_makeenvelope(west, south, east, north, 4326);
  scope := jsonb_build_object('extent', bounds, 'filters', filters, 'category', requested_category);
  if cursor_value is not null then
    if jsonb_typeof(cursor_value) is distinct from 'object' or cursor_value->'scope' is distinct from scope
      or coalesce(cursor_value->>'key', '') !~ '^(place|vacancy):[0-9a-f-]{36}$'
      or cursor_value->>'sort_at' is null
      or (cursor_value ? 'has_photo' and jsonb_typeof(cursor_value->'has_photo') not in ('boolean','null'))
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
    cursor_has_photo := coalesce((cursor_value->>'has_photo')::boolean, false);
  end if;

  with matching as not materialized (
    select entry as card, entry.sort_at, entry.kind || ':' || entry.id::text as key,
      (entry.kind = 'vacancy' and exists (
        select 1 from private.room_photos p where p.listing_id = entry.id and p.state = 'attached'
          and p.moderation_status = 'approved' and p.quality_score >= 3
      )) as has_photo
    from private.catalog_entries as entry
    where entry.point operator(extensions.&&) viewport
      and (requested_category is null or entry.category = requested_category)
      and (coalesce((filters->>'show_brokers')::boolean, false) or entry.is_broker is distinct from true)
      and (not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
      and (not (filters ? 'bhk') or entry.bhk = (filters->>'bhk')::integer)
      and (not (filters ? 'pg_sharing') or entry.pg_sharing = (filters->>'pg_sharing')::integer)
      and (not (filters ? 'gender') or entry.gender = (filters->>'gender')::private.gender
           or entry.gender = 'any')
      and (not (filters ? 'furnishing') or entry.furnishing = (filters->>'furnishing')::private.furnishing)
      and (not (filters ? 'move_in_by') or entry.available_on <= (filters->>'move_in_by')::date)
      and (not coalesce((filters->>'veg_only')::boolean, false) or entry.diet = 'veg_only')
      and (not coalesce((filters->>'no_smoking')::boolean, false) or entry.no_smoking)
      and (not coalesce((filters->>'no_alcohol')::boolean, false) or entry.no_alcohol)
      and (not coalesce((filters->>'attached_washroom')::boolean, false) or entry.attached_washroom)
      and (not (filters ? 'vibe') or entry.vibe = (filters->>'vibe')::private.vibe)
  ), card_batch as materialized (
    select * from matching
    where cursor_at is null
      or has_photo < cursor_has_photo
      or (has_photo = cursor_has_photo and (sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)))
    order by has_photo desc, sort_at desc, key
    limit batch_size + 1
  ), card_page as (
    select * from card_batch order by has_photo desc, sort_at desc, key limit batch_size
  ), pin_batch as materialized (
    select * from matching order by has_photo desc, sort_at desc, key limit 2001
  ), pin_page as (
    select * from pin_batch order by has_photo desc, sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(private.catalog_card(card) order by has_photo desc, sort_at desc, key) from card_page), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', (card).kind, 'id', (card).id, 'title', (card).title, 'category', (card).category,
      'point', jsonb_build_array(extensions.st_x((card).point), extensions.st_y((card).point)),
      'precision', (card).precision, 'rent_inr', (card).rent_inr, 'rent_basis', (card).rent_basis
    ) order by has_photo desc, sort_at desc, key) from pin_page), '[]'),
    'pins_truncated', (select count(*) > 2000 from pin_batch),
    'next_cursor', case when (select count(*) > batch_size from card_batch) then (
      select jsonb_build_object('sort_at', sort_at, 'has_photo', has_photo, 'key', key, 'scope', scope)
      from card_page order by has_photo asc, sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

alter function public.discover(jsonb) owner to gjh_catalog_reader;
revoke all on function public.discover(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.discover(jsonb) to anon, authenticated;
