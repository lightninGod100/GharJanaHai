create or replace function public.record_photo_rejection(
  p_listing uuid, p_source_origin text, p_status text, p_source_image_url text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid := gen_random_uuid();
begin
  if p_status is null or p_status not in ('flagged_nsfw','rejected_quality','no_photo_found')
    or p_source_origin is null or p_source_origin not in ('telegram','magicbricks','flatmate','nobroker','reddit','facebook','nextflat','wa_channel')
  then raise exception using errcode = '22023', message = 'Invalid photo rejection'; end if;

  insert into private.room_photos (
    id, listing_id, owner_id, state, thumbnail_key, detail_key, thumbnail_hash, detail_hash,
    reserved_until, cleaned_at, source_origin, quality_score, moderation_status, source_image_url
  ) values (
    new_id, p_listing, null, 'withdrawn', 'rejected/' || new_id || '/t', 'rejected/' || new_id || '/d',
    repeat('0', 64), repeat('0', 64), now(), now(), p_source_origin, 1, p_status, left(coalesce(p_source_image_url, ''), 500)
  );
  return true;
end;
$$;

revoke execute on function public.record_photo_rejection(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.record_photo_rejection(uuid,text,text,text) to service_role;
