-- Test isolated real database behavior without leaving public listings or consuming real quota.
begin;
do $$
declare
 tenant uuid:=gen_random_uuid();
 curator uuid:=gen_random_uuid();
 viewer uuid:=gen_random_uuid();
 locality constant uuid:='30000000-0000-4000-8000-000000000001';
 pg_location constant uuid:=md5('osm:node:9800000002')::uuid;
 tenant_listing uuid;
 demo_listing uuid;
 published uuid;
 request_id uuid;
 candidate uuid;
 report_id uuid;
 saved uuid;
 source_draft uuid;
 reference jsonb:=jsonb_build_object('kind','place','id',pg_location);
 current_day date:=private.kolkata_day(now());
 contact_result jsonb;
 preview jsonb;
 invalid_field jsonb;
 household jsonb:='{"bhk":2,"pg_sharing":1,"gender":"any","furnishing":"semi_furnished",
   "available_on":"2026-12-29","diet":"veg_preferred","no_smoking":false,"no_alcohol":null,
   "attached_washroom":true,"vibe":"balanced"}';
begin
 insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
 select id,'authenticated','authenticated','s6-check-'||id||'@example.invalid','{}','{}',now(),now()
 from (values(tenant),(curator),(viewer)) u(id);
 insert into private.curator_roles(user_id) values(curator);
 perform private.import_pg_places('[{"type":"node","id":9800000002,"name":"Synthetic S6 clock PG","lng":74.07,"lat":18.72}]',false);
 perform private.import_pg_places('[{"type":"node","id":9800000002,"name":"Synthetic S6 clock PG","lng":74.07,"lat":18.72}]',false);
 if (select count(*) from private.properties where source_key='osm:node:9800000002')<>1
   then raise exception 'Repeating the OSM seed changed property identity'; end if;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
 saved:=(public.save_listing(reference)->>'id')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',curator,'role','authenticated')::text,true);
 source_draft:=(public.save_import(jsonb_build_object('input_kind','paste','create_key',gen_random_uuid(),
  'text','Synthetic hostel vacancy'))->>'id')::uuid;
 preview:=jsonb_build_object('title','Synthetic S6 linked PG',
  'category','pg','property_id',pg_location,'locality_id',(select p.locality_id from private.properties p where p.id=pg_location),
  'point',jsonb_build_array(74.07,18.72),'rent_basis','bed','charges','[]'::jsonb);
 for invalid_field in select field from (values ('{"bhk":2.5}'::jsonb),('{"pg_sharing":"2"}'),
   ('{"pg_sharing":0}'),('{"available_on":"2026-02-30"}'),('{"gender":"mixed"}'),('{"no_smoking":"false"}')) v(field)
 loop
  begin
   perform private.validate_share_preview(preview||invalid_field);
   raise exception 'Accepted invalid household field: %',invalid_field;
  exception when sqlstate '22023' then null;
  end;
 end loop;
 candidate:=(public.submit_intake(gen_random_uuid(),source_draft,preview||household)->>'id')::uuid;
 published:=(public.review_share(candidate,'approve',jsonb_build_object('kind','source_url','verified',true,
  'url','https://www.reddit.com/r/pune/comments/abcx91/synthetic_clock_fixture/','confirmed_on',current_day))->>'listing_id')::uuid;
 if (select jsonb_build_object('bhk',bhk,'pg_sharing',pg_sharing,'gender',gender,'furnishing',furnishing,
     'available_on',available_on,'diet',diet,'no_smoking',no_smoking,'no_alcohol',no_alcohol,
     'attached_washroom',attached_washroom,'vibe',vibe) from private.listings where id=published) is distinct from household
  then raise exception 'Curated publication changed structured preview fields'; end if;
 if not private.usable_post_url('https://www.nobroker.in/property/pune/fixture/detail')
   or not private.usable_post_url('https://www.flatmate.in/room/fixture')
   or private.usable_post_url('https://www.flatmate.in/flats-for-rent-in-pune')
   or private.usable_post_url('https://t.me/s/123')
   or private.usable_post_url('https://t.me/c/123')
  then raise exception 'Source URL classification did not distinguish a listing from an index or private view'; end if;
 if public.listing_detail(reference) is not null or public.listing_detail(jsonb_build_object('kind','vacancy','id',published)) is null
  then raise exception 'PG vacancy did not replace its place'; end if;
 update private.listings set expires_at=now()-interval '1 second' where id=published;
 if public.listing_detail(reference)->>'id' is distinct from pg_location::text
  or public.listing_detail(jsonb_build_object('kind','vacancy','id',published)) is not null
  then raise exception 'Expiry did not restore the same unknown-availability place'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
 if public.get_hunt(saved)->'source_ref' is distinct from reference then raise exception 'Saved PG place identity changed'; end if;

 perform set_config('request.jwt.claims',jsonb_build_object('sub',tenant,'role','authenticated')::text,true);
 tenant_listing:=(public.publish_room(gen_random_uuid(),jsonb_build_object('title','Synthetic S6 tenant ownership',
  'locality_id',locality,'point',jsonb_build_array(74.07,18.72),'contact',jsonb_build_object('channel','telegram','handle','synthetic-tenant'),
  'charges','[{"type":"rent","state":"amount","amount_inr":12000,"due":"monthly","multiplier_months":null,"multiplier_basis":null,"first_payment_at_signing":true}]'::jsonb
  ))->>'id')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',curator,'role','authenticated')::text,true);
 perform public.curator_review_room_post(tenant_listing,'approve');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
 report_id:=(public.report_listing(tenant_listing,'claim','Synthetic unverified ownership claim')->>'id')::uuid;
 request_id:=(public.request_contact(tenant_listing)->>'id')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',curator,'role','authenticated')::text,true);
 begin
  perform public.resolve_report(report_id,'remove');
  raise exception 'Unverified claim could remove tenant ownership';
 exception when sqlstate '22023' then null;
 end;
 perform public.resolve_report(report_id,'dismiss');
 if (select owner_id from private.listings where id=tenant_listing) is distinct from tenant
  then raise exception 'Claim changed listing ownership'; end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',tenant,'role','authenticated')::text,true);
 perform public.decide_contact(request_id,'accepted');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
 perform public.reveal_contact(tenant_listing);

 for i in 1..10 loop
  insert into private.listings(title,category,source_kind,locality_id,point,precision,state,expires_at)
   values('Synthetic S6 quota vacancy','room','curated',locality,extensions.st_setsrid(extensions.st_makepoint(74.07,18.72),4326),
    'approx_area','published',now()+interval '1 day') returning id into candidate;
  insert into private.contact_paths(listing_id,kind,verified_at,poster_contact,poster_channel,permission_evidence,verified_by)
   values(candidate,'poster_permission',now(),'synthetic-third-party','telegram','Synthetic documented permission',curator);
  if i<10 then
    contact_result:=public.reveal_contact(candidate);
    if contact_result->>'handle' is distinct from 'synthetic-third-party' then raise exception 'Authorized poster handle missing'; end if;
  else
    begin
      perform public.reveal_contact(candidate);
      raise exception 'Poster permission bypassed the shared tenant cap';
    exception when sqlstate 'PT429' then null;
    end;
  end if;
 end loop;
 perform public.reveal_contact(tenant_listing);
 if (select used from private.usage_daily where scope='contact_reveal' and subject=viewer and day=current_day) is distinct from 10
  or (select count(*) from private.contact_reveal_audit where viewer_id=viewer and day=current_day)<>11
  then raise exception 'Mixed-path ledger or replay audit did not balance'; end if;

 insert into private.listings(title,category,source_kind,locality_id,point,precision,state,expires_at,is_demo)
 values('Synthetic S6 demo vacancy','room','curated',locality,extensions.st_setsrid(extensions.st_makepoint(74.07,18.72),4326),
  'approx_area','published',now()+interval '1 day',true) returning id into demo_listing;
 insert into private.contact_paths(listing_id,kind,verified_at,source_url)
 values(demo_listing,'source_url',now(),'https://www.reddit.com/r/pune/comments/abcx92/demo_fixture/');

 -- Removing the verifying account clears the recorded verifier. The candidate
 -- must leave discovery while unrelated tenant paths and demo supply stay live.
 if public.listing_detail(jsonb_build_object('kind','vacancy','id',candidate)) is null
  then raise exception 'Active permission-only fixture unavailable'; end if;
 delete from auth.users where id=curator;
 if public.listing_detail(jsonb_build_object('kind','vacancy','id',candidate)) is not null
  then raise exception 'Unverified contact-only vacancy remained public'; end if;
 begin
   perform public.reveal_contact(candidate);
   raise exception 'Removed verification still allows a reveal';
 exception when sqlstate 'PT404' then null;
 end;
 if public.listing_detail(jsonb_build_object('kind','vacancy','id',tenant_listing)) is null
  then raise exception 'Withdrawing verification hid tenant supply'; end if;
 insert into private.curator_roles(user_id) values(viewer);
 if public.listing_detail(jsonb_build_object('kind','vacancy','id',demo_listing))->>'is_demo' is distinct from 'true'
  then raise exception 'Withdrawing verification hid demo supply from dev users'; end if;
 if (select pg_get_userbyid(relowner) from pg_class where oid='private.visible_vacancies'::regclass) is distinct from 'gjh_catalog_reader'
  or has_function_privilege('anon','private.permission_path_verified(uuid)','EXECUTE')
  or has_function_privilege('authenticated','private.permission_path_verified(uuid)','EXECUTE')
  then raise exception 'Projection privilege scope changed'; end if;
end
$$;
rollback;
