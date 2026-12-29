
begin;

insert into auth.users(id) values
  ('cfbcddd2-d2ae-44db-a21a-134ba3df4952'),
  ('56426d63-d621-4051-a61d-eea4d8f5cd76');
insert into private.curator_roles(user_id) values ('56426d63-d621-4051-a61d-eea4d8f5cd76');

create temp table toggle_fixtures (kind text, initial_state text, id uuid default gen_random_uuid());
insert into toggle_fixtures (kind, initial_state) values
  ('room','pending_review'), ('room','rejected'), ('room','taken'), ('room','draft'),
  ('buddy','pending_review'), ('buddy','rejected');
grant select on toggle_fixtures to authenticated;

insert into private.listings(id, owner_id, locality_id, title, category, source_kind, point, precision, state, posted_at)
select f.id, 'cfbcddd2-d2ae-44db-a21a-134ba3df4952', loc.id, 'Toggle fixture', 'room', 'tenant',
  extensions.st_setsrid(extensions.st_makepoint(73.78,18.55),4326), 'approx_area',
  case when f.initial_state = 'rejected' then 'pending_review' else f.initial_state end,
  case when f.initial_state = 'taken' then now() - interval '15 days' end
from toggle_fixtures f cross join lateral (
  select l.id from private.localities l join private.cities c on c.id = l.city_id where c.slug = 'pune' limit 1
) loc
where f.kind = 'room';

insert into private.search_buddies(id, owner_id, city_slug, display_name, role_blurb, preferred_areas,
  move_in, contact_channel, contact_handle, state)
select id, 'cfbcddd2-d2ae-44db-a21a-134ba3df4952', 'pune', 'Toggle fixture', 'House hunting', array['Baner'],
  'Soon', 'telegram', 'toggle_fixture', 'pending_review'
from toggle_fixtures where kind = 'buddy';

do $$
begin
  if has_function_privilege('anon', 'public.curator_review_room_post(uuid,text)', 'execute')
    or has_function_privilege('anon', 'public.curator_review_buddy_post(uuid,text)', 'execute')
    or has_function_privilege('service_role', 'public.curator_review_room_post(uuid,text)', 'execute')
    or has_function_privilege('service_role', 'public.curator_review_buddy_post(uuid,text)', 'execute')
  then raise exception 'Review RPC privileges changed'; end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"cfbcddd2-d2ae-44db-a21a-134ba3df4952"}', true);
do $$
begin
  begin
    perform public.curator_review_room_post((select id from toggle_fixtures where kind = 'room' and initial_state = 'taken'), 'publish');
    raise exception 'Non-curator published a room';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.curator_review_buddy_post((select id from toggle_fixtures where kind = 'buddy' and initial_state = 'pending_review'), 'unpublish');
    raise exception 'Non-curator could access the buddy review RPC';
  exception when insufficient_privilege then null;
  end;
end
$$;

select set_config('request.jwt.claims', '{"sub":"56426d63-d621-4051-a61d-eea4d8f5cd76"}', true);
do $$
declare
  live_room uuid := (select id from toggle_fixtures where kind = 'room' and initial_state = 'pending_review');
  rejected_room uuid := (select id from toggle_fixtures where kind = 'room' and initial_state = 'rejected');
  taken_room uuid := (select id from toggle_fixtures where kind = 'room' and initial_state = 'taken');
  draft_room uuid := (select id from toggle_fixtures where kind = 'room' and initial_state = 'draft');
  live_buddy uuid := (select id from toggle_fixtures where kind = 'buddy' and initial_state = 'pending_review');
  rejected_buddy uuid := (select id from toggle_fixtures where kind = 'buddy' and initial_state = 'rejected');
begin
  perform public.curator_review_room_post(live_room, 'approve');
  perform public.curator_review_buddy_post(live_buddy, 'approve');
  perform public.curator_review_room_post(rejected_room, 'reject');
  perform public.curator_review_buddy_post(rejected_buddy, 'reject');
  if (select state from public.curator_list_room_posts() where id = rejected_room) is distinct from 'rejected'
    or (select state from public.curator_list_buddy_posts() where id = rejected_buddy) is distinct from 'rejected'
  then raise exception 'Reject did not set both states'; end if;

  perform public.curator_review_room_post(live_room, 'unpublish');
  perform public.curator_review_buddy_post(live_buddy, 'unpublish');
  if (select state from public.curator_list_room_posts() where id = live_room) is distinct from 'unpublished'
    or (select state from public.curator_list_buddy_posts() where id = live_buddy) is distinct from 'closed'
  then raise exception 'Unpublish did not set both states'; end if;

  begin
    perform public.curator_review_room_post(draft_room, 'publish');
    raise exception 'A draft room could be published';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.curator_review_buddy_post(live_buddy, 'unpublish');
    raise exception 'A closed buddy could be unpublished again';
  exception when sqlstate 'PT409' then null;
  end;

  perform public.curator_review_room_post(live_room, 'publish');
  perform public.curator_review_room_post(rejected_room, 'publish');
  perform public.curator_review_room_post(taken_room, 'publish');
  perform public.curator_review_buddy_post(live_buddy, 'publish');
  perform public.curator_review_buddy_post(rejected_buddy, 'publish');
end
$$;

reset role;
do $$
begin
  if (select count(*) from private.listings l join toggle_fixtures f using (id)
    where f.kind = 'room' and f.initial_state <> 'draft' and l.state = 'published'
    and l.posted_at = case when f.initial_state = 'taken' then now() - interval '15 days' else now() end
    and l.last_confirmed_at = now() and l.expires_at = now() + interval '30 days') <> 3
  then raise exception 'Room publication did not preserve posting dates and renew expiry'; end if;

  if (select count(*) from private.search_buddies b join toggle_fixtures f using (id)
    where f.kind = 'buddy' and b.state = 'active' and b.expires_at = now() + interval '21 days') <> 2
  then raise exception 'Buddy publication did not renew expiry'; end if;
end
$$;

rollback;
