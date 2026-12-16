grant select (source_origin) on private.room_photos to gjh_catalog_reader;

alter table private.room_photos
  drop constraint if exists room_photos_moderation_status_check,
  add constraint room_photos_moderation_status_check
    check (moderation_status in ('approved','flagged_nsfw','rejected_quality','no_photo_found'));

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
  cursor_rank_score integer;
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
      or (cursor_value ? 'rank_score' and (
        jsonb_typeof(cursor_value->'rank_score') <> 'number' or cursor_value->>'rank_score' !~ '^[0-9]{1,3}$'
      ))
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
    cursor_rank_score := coalesce((cursor_value->>'rank_score')::integer, 0);
  end if;

  with matching as materialized (
    select entry as card, entry.sort_at, entry.kind || ':' || entry.id::text as key,
      (
        case when entry.kind = 'vacancy' then 10 + coalesce((
          select max(case
            when p.source_origin in ('tenant','telegram','reddit','facebook') then 60
            when p.source_origin in ('nobroker','magicbricks','flatmate') then 20
            else 0
          end)
          from private.room_photos p
          where p.listing_id = entry.id and p.state = 'attached'
            and p.moderation_status = 'approved' and p.quality_score >= 3
        ), 0) else 0 end
        + case when entry.rent_inr is not null then 20 else 0 end
        + case when entry.kind = 'vacancy' and (
          select coalesce(bool_or(c.type = 'deposit'), false) or count(*) >= 2
          from private.listing_charges c where c.listing_id = entry.id and c.amount_inr is not null
        ) then 10 else 0 end
        + case when entry.bhk is not null or entry.furnishing is not null or entry.available_on is not null
          then 5 else 0 end
      ) as rank_score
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
      or rank_score < cursor_rank_score
      or (rank_score = cursor_rank_score and (sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)))
    order by rank_score desc, sort_at desc, key
    limit batch_size + 1
  ), card_page as (
    select * from card_batch order by rank_score desc, sort_at desc, key limit batch_size
  ), pin_batch as materialized (
    select * from matching where cursor_value is null
    order by rank_score desc, sort_at desc, key limit 2001
  ), pin_page as (
    select * from pin_batch order by rank_score desc, sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(private.catalog_card(card) order by rank_score desc, sort_at desc, key) from card_page), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', (card).kind, 'id', (card).id, 'title', (card).title, 'category', (card).category,
      'point', jsonb_build_array(extensions.st_x((card).point), extensions.st_y((card).point)),
      'precision', (card).precision, 'rent_inr', (card).rent_inr, 'rent_basis', (card).rent_basis
    ) order by rank_score desc, sort_at desc, key) from pin_page), '[]'),
    'pins_truncated', (select count(*) > 2000 from pin_batch),
    'next_cursor', case when (select count(*) > batch_size from card_batch) then (
      select jsonb_build_object('sort_at', sort_at, 'rank_score', rank_score, 'key', key, 'scope', scope)
      from card_page order by rank_score asc, sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

alter function public.discover(jsonb) owner to gjh_catalog_reader;
revoke all on function public.discover(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.discover(jsonb) to anon, authenticated;

create or replace function public.listings_needing_photos(p_limit integer default 12)
returns jsonb language sql stable security definer set search_path = '' as $$
  with candidates as (
    select l.id, l.posted_at, cp.source_url,
      case
        when cp.source_url ~* '^https://t\.me/' then 'telegram'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*nobroker\.in/' then 'nobroker'
        when cp.source_url ~* '^https://([a-z0-9-]+\.)*magicbricks\.com/' then 'magicbricks'
      end as source_origin
    from private.listings l
    join private.contact_paths cp on cp.listing_id = l.id and cp.source_url is not null
    where l.state = 'published' and not l.is_demo
      and (l.expires_at is null or l.expires_at > now())
      and not exists (select 1 from private.room_photos p where p.listing_id = l.id)
  ), batch as (
    select distinct on (id) id, posted_at, source_url, source_origin,
      case source_origin when 'telegram' then 1 when 'nobroker' then 2 else 3 end as priority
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
$$;

create or replace function public.record_photo_rejection(
  p_listing uuid, p_source_origin text, p_status text, p_source_image_url text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
begin
  if p_status is null or p_status not in ('flagged_nsfw','rejected_quality','no_photo_found')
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

-- Existing profiles may predate the restored channel and length restrictions.
alter table private.search_buddies
  add constraint search_buddies_contact_channel_check
    check (contact_channel is null or contact_channel in ('whatsapp','telegram','phone')) not valid,
  add constraint search_buddies_contact_handle_length_check check (length(contact_handle) <= 120) not valid,
  add constraint search_buddies_city_slug_length_check check (length(city_slug) <= 40) not valid;

create or replace function public.post_search_buddy(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.hunt_actor();
  new_id uuid;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if jsonb_typeof(p_input) is distinct from 'object' or
    (p_input-array['display_name','city_slug','role_blurb','preferred_areas','budget_min_inr','budget_max_inr',
      'move_in','tags','gender','contact_channel','contact_handle']) <> '{}'::jsonb
  then raise exception using errcode='22023',message='Invalid buddy profile'; end if;

  if exists (select from unnest(array['display_name','role_blurb','move_in','contact_handle']) k
       where jsonb_typeof(p_input->k) is distinct from 'string')
    or length(btrim(p_input->>'display_name')) not between 1 and 80
    or length(btrim(p_input->>'role_blurb')) not between 1 and 120
    or length(btrim(p_input->>'move_in')) not between 1 and 40
    or coalesce(p_input->>'contact_channel','') not in ('whatsapp','telegram','phone')
    or length(btrim(p_input->>'contact_handle')) not between 1 and 120
    or (p_input ? 'city_slug' and (jsonb_typeof(p_input->'city_slug')<>'string' or length(btrim(p_input->>'city_slug')) not between 1 and 40))
    or exists (select from unnest(array['budget_min_inr','budget_max_inr']) k where p_input->>k is not null
       and (jsonb_typeof(p_input->k)<>'number' or (p_input->>k) !~ '^[0-9]+$'))
  then raise exception using errcode='22023',message='Invalid buddy details'; end if;

  insert into private.search_buddies(owner_id,city_slug,display_name,role_blurb,preferred_areas,budget_min_inr,
    budget_max_inr,move_in,tags,gender,contact_channel,contact_handle)
  values(actor,coalesce(btrim(p_input->>'city_slug'),'pune'),btrim(p_input->>'display_name'),btrim(p_input->>'role_blurb'),
    private.buddy_labels(p_input->'preferred_areas',1,6),(p_input->>'budget_min_inr')::integer,
    (p_input->>'budget_max_inr')::integer,btrim(p_input->>'move_in'),private.buddy_labels(coalesce(p_input->'tags','[]'),0,5),
    (p_input->>'gender')::private.gender,p_input->>'contact_channel',btrim(p_input->>'contact_handle'))
  returning id into new_id;
  return jsonb_build_object('id',new_id);
end
$$;

create function public.commute_refresh_manifest()
returns jsonb language sql stable security definer set search_path = '' as $$
  with pune as (
    select id from private.cities where slug = 'pune' and public_enabled
  )
  select jsonb_build_object(
    'localities', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'point', jsonb_build_array(
        extensions.st_x(l.representative_point), extensions.st_y(l.representative_point)
      )) order by l.id)
      from private.localities l join pune on pune.id = l.city_id
      where l.representative_point is not null
    ), '[]'::jsonb),
    'hubs', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'point', jsonb_build_array(
        extensions.st_x(h.point), extensions.st_y(h.point)
      )) order by h.id)
      from private.hubs h join pune on pune.id = h.city_id
    ), '[]'::jsonb)
  );
$$;

create function public.apply_commutes(p_version uuid, p_source text, p_routes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform private.publish_commutes(p_version, false, p_source, p_routes);
  return jsonb_array_length(p_routes);
end
$$;

revoke all on function public.commute_refresh_manifest(), public.apply_commutes(uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.commute_refresh_manifest(), public.apply_commutes(uuid,text,jsonb)
  to service_role;
