-- Run with psql on an isolated migrated database. Borrow the previous RPC
-- inside this rollback-only transaction so its unchanged views act as oracle.
\set ON_ERROR_STOP on
begin;
select pg_get_functiondef('public.discover(jsonb)'::regprocedure) as restore_rpc \gset
\ir ../../supabase/migrations/20261226020000_discover_locations_and_contact_index.sql
select replace(pg_get_functiondef('public.discover(jsonb)'::regprocedure),
  'FUNCTION public.discover(', 'FUNCTION pg_temp.original_discover(') \gexec
:restore_rpc
;

insert into auth.users(id,email) values (md5('facts-dev')::uuid,'facts-dev@example.invalid');
insert into private.curator_roles values (md5('facts-dev')::uuid);
insert into private.localities(id,city_id,name)
select md5('facts-area')::uuid,id,'Hinjewadi Phase 2' from private.cities where slug='pune';
insert into private.properties(id,locality_id,title,point,precision,is_public)
select md5('facts-place'||i)::uuid,md5('facts-area')::uuid,'Facts PG '||i,
  extensions.st_setsrid(extensions.st_makepoint(2,2),4326),'approx_area',true from generate_series(1,2) i;

insert into private.listings(id,locality_id,title,category,source_kind,point,precision,state,expires_at,
  rent_basis,gender,furnishing,is_test,posted_at,first_seen_at,property_id,owner_id)
select md5('facts-'||i)::uuid,md5('facts-area')::uuid,'Facts '||i,
  (case when i=12 then 'pg' when i%2=0 then 'flat' else 'room' end)::private.catalog_category,'curated',
  extensions.st_setsrid(extensions.st_makepoint(2,2),4326),'approx_area','published',now()+interval '1 day',
  'room','any',case when i%2=0 then 'furnished'::private.furnishing end,i=12,
  now()-i*interval '1 hour',now(),case when i=12 then md5('facts-place1')::uuid end,md5('facts-dev')::uuid
from generate_series(1,12) i;
insert into private.contact_paths(listing_id,kind,source_url,verified_at)
select md5('facts-'||i)::uuid,'source_url','https://t.me/facts/'||i,now() from generate_series(1,12) i;
insert into private.listing_charges(listing_id,type,state,amount_inr,due,first_payment_at_signing)
select md5('facts-'||i)::uuid,'rent','amount',10000+i%3,'monthly',true from generate_series(1,10) i;
insert into private.listing_charges(listing_id,type,state,multiplier_months,multiplier_basis,due)
values(md5('facts-2')::uuid,'deposit','amount',2,'room','signing');
insert into private.room_photos(listing_id,state,thumbnail_key,detail_key,thumbnail_hash,detail_hash,moderation_status)
select md5('facts-'||i)::uuid,'attached','facts-thumb'||i,'facts-detail'||i,'h','h',
  case when i=1 then 'rejected_quality' else 'approved' end from generate_series(1,3) i;

set local role anon;
do $$
begin
  perform public.discover('{"extent":[1.9,1.9,2.1,2.1],"filters":{"show_test":true}}');
  raise exception 'anon accessed show_test';
exception when insufficient_privilege then null;
end $$;
reset role;

do $$
declare
  base jsonb := '{"extent":[1.9,1.9,2.1,2.1],"page_size":2}';
  q jsonb; expected jsonb; actual jsonb; opt jsonb; mode text; dev boolean;
begin
  foreach dev in array array[false,true] loop
    perform set_config('request.jwt.claim.sub',case when dev then md5('facts-dev')::uuid::text else '' end,true);
    if public.is_dev_user() is distinct from dev then raise exception 'invalid actor'; end if;
    perform set_config('role',case when dev then 'authenticated' else 'anon' end,true);
    foreach mode in array array['recommended','fresh','monthly_asc','monthly_desc','signing_asc','signing_desc'] loop
      for opt in select value from jsonb_array_elements('[
        {},{"include_pins":false},{"category":"flat"},{"categories":["room","flat"]},
        {"filters":{"min_rent":10001,"max_rent":10002,"monthly_budget":true}},
        {"filters":{"min_rent":10001,"gender":"female","furnishing":["unknown","furnished"]}},
        {"filters":{"locations":["Hinjawadi Ph 2"]}},{"filters":{"has_photos":true}},
        {"filters":{"has_contact":true}},{"filters":{"source_type":"social"}},
        {"extent":[2.2,2.2,2.3,2.3]}]'::jsonb || case when dev then
        '[{"filters":{"show_test":true}},{"filters":{"photo_mode":"without"}},{"filters":{"platform":"telegram","photo_mode":"with"}}]'
        else '[]' end::jsonb) loop
        q := base || opt || jsonb_build_object('sort',mode);
        for page in 1..3 loop
          expected := pg_temp.original_discover(q);
          actual := public.discover(q);
          if actual is distinct from expected then raise exception 'parity mismatch %, dev %, page %',q,dev,page; end if;
          if opt='{}' and jsonb_array_length(actual->'cards')<>2 then raise exception 'missing page'; end if;
          exit when expected->'next_cursor'='null';
          q := q || jsonb_build_object('cursor',expected->'next_cursor');
        end loop;
      end loop;
    end loop;
    reset role;
  end loop;
end $$;
select set_config('request.jwt.claim.sub','',true);

do $$
declare
  target uuid := md5('facts-1')::uuid;
  q jsonb := '{"extent":[1.9,1.9,2.1,2.1],"filters":{"locations":["Facts 1"],"max_rent":10001}}';
  n int := (public.discover(q)->>'total_vacancies')::int;
begin
  if n<>2 then raise exception 'fixture count %',n; end if;
  update private.listings set state='unpublished' where id=target;
  if (public.discover(q)->>'total_vacancies')::int<>n-1 then raise exception 'unpublish'; end if;
  update private.listings set state='published',expires_at=now() where id=target;
  if (public.discover(q)->>'total_vacancies')::int<>n-1 then raise exception 'expiry'; end if;
  update private.listings set expires_at=now()+interval '1 day' where id=target;
  update private.contact_paths set revoked_at=now() where listing_id=target;
  if (public.discover(q)->>'total_vacancies')::int<>n-1 then raise exception 'revoke'; end if;
  insert into private.contact_methods(id,owner_id,channel,handle)
    values(target,md5('facts-dev')::uuid,'telegram','fixture');
  insert into private.contact_paths(listing_id,kind,contact_method_id,verified_at)
    values(target,'tenant_request',target,now());
  if (public.discover(q)->>'total_vacancies')::int<>n then raise exception 'tenant'; end if;
  update private.contact_methods set revoked_at=now() where id=target;
  if (public.discover(q)->>'total_vacancies')::int<>n-1 then raise exception 'method revoke'; end if;
  update private.contact_paths set revoked_at=null where listing_id=target;
  insert into private.contact_paths(listing_id,kind,source_url,verified_at)
    values(target,'source_url','https://example.com/future',now()+interval '1 day');
  update private.room_photos set state='attached',moderation_status='approved' where listing_id=target;
  if public.discover(q) is distinct from pg_temp.original_discover(q)
     or public.discover(q)#>>'{cards,0,thumbnail_key}' is distinct from 'facts-thumb1' then raise exception 'approval'; end if;
  delete from private.room_photos where listing_id=target;
  if (select has_approved_photo from private.listing_catalog_facts where listing_id=target) or
    public.discover(q) is distinct from pg_temp.original_discover(q) then raise exception 'photo removal'; end if;
  update private.listings set title='Facts 1 updated',point=extensions.st_setsrid(extensions.st_makepoint(2.01,2),4326)
    where id=target;
  if public.discover(q) is distinct from pg_temp.original_discover(q) then raise exception 'pin update'; end if;
  update private.listing_charges set amount_inr=20000 where listing_id=target;
  if (public.discover(q)->>'total_vacancies')::int<>n-1 then raise exception 'rent'; end if;
end $$;
rollback;
