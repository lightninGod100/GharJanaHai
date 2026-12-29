begin;

insert into auth.users(id) values
  ('5e660edf-3a31-41a5-bee6-07ba2daaf12d'),
  ('8edd7385-712e-4206-b5c2-b2c6be5c526c');
insert into private.curator_roles(user_id) values ('8edd7385-712e-4206-b5c2-b2c6be5c526c');

select set_config('review.locality', l.id::text, true)
from private.localities l join private.cities c on c.id = l.city_id
where c.slug = 'pune' limit 1;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub','5e660edf-3a31-41a5-bee6-07ba2daaf12d')::text, true);
do $$
declare
  room jsonb := jsonb_build_object(
    'title', 'Approval fixture', 'locality_id', current_setting('review.locality'),
    'point', jsonb_build_array(73.78, 18.55),
    'charges', '[{"type":"rent","state":"amount","amount_inr":14500,"due":"monthly","multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":true}]'::jsonb,
    'contact', '{"channel":"telegram","handle":"approval_fixture"}'::jsonb);
  buddy jsonb := '{"display_name":"Approval fixture","role_blurb":"Looking near Baner","preferred_areas":["Baner"],"budget_max_inr":99999,"move_in":"Soon","contact_channel":"telegram","contact_handle":"approval_fixture"}';
  room_id uuid;
  buddy_id uuid;
begin
  room_id := (public.publish_room(gen_random_uuid(), room)->>'id')::uuid;
  buddy_id := (public.post_search_buddy(buddy)->>'id')::uuid;
  perform set_config('review.room', room_id::text, true);
  perform set_config('review.buddy', buddy_id::text, true);
  perform set_config('review.rejected_room', public.publish_room(gen_random_uuid(), room)->>'id', true);
  perform set_config('review.rejected_buddy', public.post_search_buddy(buddy || '{"seeker_mode":"room_seeker"}')->>'id', true);
  perform set_config('review.withdrawn_room', public.publish_room(gen_random_uuid(), room)->>'id', true);

  if not public.my_listings() @> jsonb_build_array(jsonb_build_object('id',room_id,'state','pending_review','is_live',false))
    or not public.my_search_buddies() @> jsonb_build_array(jsonb_build_object('id',buddy_id,'state','pending_review'))
  then raise exception 'New submissions must be pending and visible to their owners'; end if;

  perform set_config('review.photo', public.reserve_room_photo(room_id, repeat('a',64), repeat('b',64),
    'image/webp', true)->>'id', true);
  if public.manage_room(current_setting('review.withdrawn_room')::uuid, 'withdraw_contact')->>'state' <> 'unpublished' then
    raise exception 'Pending rooms must remain withdrawable';
  end if;

  begin
    perform public.curator_list_room_posts();
    raise exception 'Non-curator read the room queue';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.curator_review_room_post(room_id, 'approve');
    raise exception 'Non-curator approved a room';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.curator_list_buddy_posts();
    raise exception 'Non-curator read the buddy queue';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.curator_review_buddy_post(buddy_id, 'approve');
    raise exception 'Non-curator approved a buddy';
  exception when insufficient_privilege then null;
  end;
end
$$;

set local role service_role;
do $$
begin
  if not public.seal_room_photo(current_setting('review.room')::uuid, current_setting('review.photo')::uuid,
    '5e660edf-3a31-41a5-bee6-07ba2daaf12d') then
    raise exception 'Pending room photo could not be attached';
  end if;
  perform public.claim_expired_photo_cleanup();
end
$$;

reset role;
do $$
begin
  if exists(select from private.visible_vacancies where id in (
    current_setting('review.room')::uuid, current_setting('review.rejected_room')::uuid))
  then raise exception 'Pending room is publicly visible'; end if;
end
$$;

set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare
  room_id uuid := current_setting('review.room')::uuid;
  buddy_id uuid := current_setting('review.buddy')::uuid;
begin
  if public.list_search_buddies() @> jsonb_build_array(jsonb_build_object('id',buddy_id))
    or public.list_search_buddies_page()->'items' @> jsonb_build_array(jsonb_build_object('id',buddy_id))
    or public.listing_detail(jsonb_build_object('kind','vacancy','id',room_id)) is not null
    or public.listing_photos(array[room_id]) ? room_id::text
  then raise exception 'Public readers can see a pending submission'; end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub','8edd7385-712e-4206-b5c2-b2c6be5c526c')::text, true);
do $$
declare
  room_id uuid := current_setting('review.room')::uuid;
  buddy_id uuid := current_setting('review.buddy')::uuid;
begin
  if not exists(select from public.curator_list_room_posts() where id = room_id
    and state = 'pending_review' and rent_inr = 14500 and thumbnail_key is not null)
    or (select state from public.curator_list_buddy_posts() limit 1) is distinct from 'pending_review'
  then raise exception 'Pending submissions are missing from the curator queues'; end if;
  perform public.curator_review_room_post(room_id, 'approve');
  perform public.curator_review_buddy_post(buddy_id, 'approve');
  perform public.curator_review_room_post(current_setting('review.rejected_room')::uuid, 'reject');
  perform public.curator_review_buddy_post(current_setting('review.rejected_buddy')::uuid, 'reject');

  begin
    perform public.curator_review_room_post(current_setting('review.withdrawn_room')::uuid, 'approve');
    raise exception 'Curator approved a withdrawn room';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.curator_review_buddy_post(buddy_id, 'reject');
    raise exception 'A second review overwrote the first decision';
  exception when sqlstate 'PT409' then null;
  end;
end
$$;

reset role;
do $$
begin
  if not exists(select from private.visible_vacancies where id = current_setting('review.room')::uuid
    and posted_at = now() and last_confirmed_at = now() and expires_at = now() + interval '30 days')
    or exists(select from private.visible_vacancies where id = current_setting('review.rejected_room')::uuid)
    or not exists(select from private.search_buddies where id = current_setting('review.buddy')::uuid
      and expires_at = now() + interval '21 days')
  then raise exception 'Approval did not set public visibility and expiry correctly'; end if;
end
$$;

set local role anon;
select set_config('request.jwt.claims', '', true);
do $$
declare
  room_id uuid := current_setting('review.room')::uuid;
  buddy_id uuid := current_setting('review.buddy')::uuid;
  rejected_id uuid := current_setting('review.rejected_buddy')::uuid;
  legacy jsonb := public.list_search_buddies();
  paged jsonb := public.list_search_buddies_page()->'items';
begin
  if public.listing_detail(jsonb_build_object('kind','vacancy','id',room_id)) is null
    or not public.listing_photos(array[room_id]) ? room_id::text
    or public.listing_detail(jsonb_build_object('kind','vacancy','id',current_setting('review.rejected_room')::uuid)) is not null
  then raise exception 'Public room and photo visibility did not follow the review outcome'; end if;
  if not legacy @> jsonb_build_array(jsonb_build_object('id',buddy_id))
    or not paged @> jsonb_build_array(jsonb_build_object('id',buddy_id))
    or legacy @> jsonb_build_array(jsonb_build_object('id',rejected_id))
    or paged @> jsonb_build_array(jsonb_build_object('id',rejected_id))
  then raise exception 'Public buddy visibility did not follow the review outcome'; end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub','5e660edf-3a31-41a5-bee6-07ba2daaf12d')::text, true);
do $$
declare
  rejected_buddy uuid := current_setting('review.rejected_buddy')::uuid;
begin
  if not public.my_listings() @> jsonb_build_array(jsonb_build_object(
    'id',current_setting('review.rejected_room')::uuid,'state','rejected','is_live',false))
    or not public.my_search_buddies() @> jsonb_build_array(jsonb_build_object('id',rejected_buddy,'state','rejected'))
    or not (public.delete_search_buddy(rejected_buddy)->>'deleted')::boolean
  then raise exception 'Owners lost access to rejected posts'; end if;
end
$$;

rollback;
