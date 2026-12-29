begin;

insert into auth.users(id) values
  ('348c58d2-e586-4af1-a616-090f1ab81b3b'),
  ('348c58d2-e586-4af1-a616-090f1ab81b3c');

create temp table delete_rooms (id uuid default gen_random_uuid(), state text);
insert into delete_rooms(state) values ('pending_review'), ('unpublished'), ('published'), ('rejected'), ('taken');
grant select on delete_rooms to authenticated;

insert into private.listings(id, owner_id, locality_id, title, category, source_kind, point, precision, state, posted_at, expires_at)
select r.id, '348c58d2-e586-4af1-a616-090f1ab81b3b', loc.id, 'Delete fixture', 'room', 'tenant',
  extensions.st_setsrid(extensions.st_makepoint(73.78,18.55),4326), 'approx_area', r.state,
  case when r.state = 'pending_review' then null else now() end, case when r.state = 'published' then now() + interval '1 day' end
from delete_rooms r cross join lateral (
  select l.id from private.localities l join private.cities c on c.id = l.city_id where c.slug = 'pune' limit 1
) loc;

insert into private.room_photos(listing_id,owner_id,state,thumbnail_key,detail_key,thumbnail_hash,detail_hash)
select id, '348c58d2-e586-4af1-a616-090f1ab81b3b', 'attached',
  'owner-delete/thumb', 'owner-delete/detail', repeat('a',64), repeat('b',64)
from delete_rooms where state = 'published';

insert into private.contact_methods(id,owner_id,channel,handle)
values ('348c58d2-e586-4af1-a616-090f1ab81b3d','348c58d2-e586-4af1-a616-090f1ab81b3b','telegram','delete_fixture');
insert into private.contact_paths(listing_id,kind,contact_method_id)
select id,'tenant_request','348c58d2-e586-4af1-a616-090f1ab81b3d' from delete_rooms where state = 'published';
insert into private.connection_requests(listing_id,seeker_id)
select id,'348c58d2-e586-4af1-a616-090f1ab81b3c' from delete_rooms where state = 'published';

insert into private.imports(id,owner_id,create_key,input_kind)
values ('348c58d2-e586-4af1-a616-090f1ab81b3e','348c58d2-e586-4af1-a616-090f1ab81b3b',gen_random_uuid(),'screenshot');
insert into private.import_attachments(key,owner_id,draft_id,mime)
values ('owner-delete/source','348c58d2-e586-4af1-a616-090f1ab81b3b','348c58d2-e586-4af1-a616-090f1ab81b3e','image/webp');
insert into private.import_attempts(draft_id,idempotency_key,revision,state,lease_token,lease_until)
values ('348c58d2-e586-4af1-a616-090f1ab81b3e',gen_random_uuid(),0,'reserved',gen_random_uuid(),now());

do $$
declare
  rpc text;
begin
  foreach rpc in array array['public.delete_my_room(uuid)', 'public.delete_import_draft(uuid)'] loop
    if has_function_privilege('anon', rpc, 'execute')
      or has_function_privilege('service_role', rpc, 'execute')
      or not has_function_privilege('authenticated', rpc, 'execute')
    then raise exception 'Unexpected delete RPC grants for %', rpc; end if;
  end loop;
end
$$;

set local role anon;
do $$
begin
  begin
    perform public.delete_my_room(null);
    raise exception 'Anonymous room deletion was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.delete_import_draft(null);
    raise exception 'Anonymous draft deletion was allowed';
  exception when insufficient_privilege then null;
  end;
end
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"348c58d2-e586-4af1-a616-090f1ab81b3c"}', true);
do $$
begin
  begin
    perform public.delete_my_room((select id from delete_rooms where state = 'published'));
    raise exception 'Another user deleted the room';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform public.delete_import_draft('348c58d2-e586-4af1-a616-090f1ab81b3e');
    raise exception 'Another user deleted the draft';
  exception when sqlstate 'PT404' then null;
  end;
end
$$;

select set_config('request.jwt.claims', '{"sub":"348c58d2-e586-4af1-a616-090f1ab81b3b"}', true);
do $$
declare
  room_id uuid;
  draft_id uuid := '348c58d2-e586-4af1-a616-090f1ab81b3e';
begin
  for room_id in select id from delete_rooms loop
    if public.delete_my_room(room_id) is distinct from jsonb_build_object('deleted',true,'id',room_id)
    then raise exception 'Owner room deletion failed for %',room_id; end if;
  end loop;
  if public.delete_import_draft(draft_id) is distinct from jsonb_build_object('deleted',true,'id',draft_id)
  then raise exception 'Owner draft deletion failed'; end if;
end
$$;

reset role;
do $$
begin
  if exists(select 1 from private.listings where id in (select id from delete_rooms))
    or exists(select 1 from private.contact_paths where listing_id in (select id from delete_rooms))
    or exists(select 1 from private.connection_requests where listing_id in (select id from delete_rooms))
  then raise exception 'Room or contact children survived deletion'; end if;

  if not exists(select 1 from private.contact_methods where id = '348c58d2-e586-4af1-a616-090f1ab81b3d' and revoked_at is not null)
  then raise exception 'Room contact method was not revoked'; end if;
  if not exists(select 1 from private.room_photos where thumbnail_key = 'owner-delete/thumb' and state = 'withdrawn')
  then raise exception 'Room photo was not withdrawn for cleanup'; end if;

  if exists(select 1 from private.imports where id = '348c58d2-e586-4af1-a616-090f1ab81b3e')
    or exists(select 1 from private.import_attempts where draft_id = '348c58d2-e586-4af1-a616-090f1ab81b3e')
  then raise exception 'Import or extract attempt survived deletion'; end if;
  if not exists(select 1 from private.import_attachments where key = 'owner-delete/source' and deleted_at is not null)
  then raise exception 'Source image was not marked for cleanup'; end if;
end
$$;

rollback;
