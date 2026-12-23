-- Keep eight-argument callers working through the optional position.
drop function if exists public.attach_ingested_photo(uuid,text,text,text,text,text,smallint,text);

create or replace function public.attach_ingested_photo(
  p_listing uuid, p_thumbnail_key text, p_detail_key text, p_thumbnail_hash text,
  p_detail_hash text, p_source_origin text, p_quality_score smallint, p_source_image_url text,
  p_position smallint default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
  occupied smallint[];
  duplicate_hash boolean;
  photo_position smallint := p_position;
begin
  -- Serialize competing attachments before inspecting the gallery.
  perform 1 from private.listings where id = p_listing and state = 'published' for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Published listing required';
  end if;
  if p_quality_score is null or p_quality_score not between 1 and 5
    or coalesce(p_thumbnail_hash, '') !~ '^[0-9a-f]{64}$'
    or coalesce(p_detail_hash, '') !~ '^[0-9a-f]{64}$'
  then raise exception using errcode = '22023', message = 'Invalid photo quality or hashes'; end if;

  if p_position not between 0 and 2 then
    raise exception using errcode = '22023', message = 'Invalid photo position';
  end if;

  select array_agg(position), bool_or(thumbnail_hash = p_thumbnail_hash)
    into occupied, duplicate_hash
  from private.room_photos where listing_id = p_listing and state = 'attached';
  if cardinality(occupied) >= 3 or duplicate_hash or photo_position = any(occupied) then
    return jsonb_build_object('attached', false);
  end if;

  if photo_position is null then
    select min(slot) into photo_position
    from generate_series(0, 2) as slots(slot)
    where not (slot = any(coalesce(occupied, '{}'::smallint[])));
  end if;

  insert into private.room_photos(
    listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    source_origin, quality_score, moderation_status, source_image_url, position
  ) values (
    p_listing, null, 'attached', p_thumbnail_key, p_detail_key, p_thumbnail_hash, p_detail_hash,
    p_source_origin, p_quality_score, 'approved', p_source_image_url, photo_position
  ) returning id into new_id;
  return jsonb_build_object('id', new_id, 'attached', true);
end
$$;

revoke all on function public.attach_ingested_photo(uuid,text,text,text,text,text,smallint,text,smallint)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_ingested_photo(uuid,text,text,text,text,text,smallint,text,smallint)
  to service_role;
