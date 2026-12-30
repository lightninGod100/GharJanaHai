\set ON_ERROR_STOP on
begin;
insert into auth.users (id,email) values ('ba000000-0000-4000-8000-000000000022','queue-pages@example.com');
insert into private.curator_roles values ('ba000000-0000-4000-8000-000000000022');
insert into private.share_requests(owner_id,create_key,input_kind,state,preview)
select 'ba000000-0000-4000-8000-000000000022',gen_random_uuid(),'paste','pending',
 jsonb_build_object('title','Paging fixture '||n,'category','flat','charges','[]'::jsonb)
from generate_series(1,41) n;
insert into private.ingest_sources(kind,handle,label,city_id)
select 'reddit_api','paging_fixture','Paging fixture',id from private.cities where slug='pune';
insert into private.ingest_items(source_id,external_id,stage,raw_text,flags)
select id,n::text,'failed','Paging fixture '||n,array['paging_fixture']
from private.ingest_sources cross join generate_series(1,41) n where handle='paging_fixture';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ba000000-0000-4000-8000-000000000022"}',true);
do $$
declare a jsonb; b jsonb; badges jsonb;
begin
 a := public.list_curation_v2('{"q":"Paging fixture"}');
 b := public.list_curation_v2(jsonb_build_object('q','Paging fixture','cursor',a->'next_cursor'));
 assert jsonb_array_length(a->'items')=20 and jsonb_array_length(b->'items')=20;
 assert a#>>'{counts,filtered_total}'='41' and b->'counts'='null';
 assert b->'available_flags'='[]' and b->'available_cities'='[]' and b->'available_platforms'='[]';
 assert not exists(select from jsonb_array_elements(a->'items') x join jsonb_array_elements(b->'items') y on x->>'id'=y->>'id');
 a := public.curator_incomplete_ingest(false,'pune','paging_fixture');
 b := public.curator_incomplete_ingest(false,'pune','paging_fixture','fetched_desc',20,(a->>'next_cursor')::int);
 assert a->>'filtered_total'='41' and b->'filtered_total'='null';
 assert jsonb_array_length(a->'items')=20 and jsonb_array_length(b->'items')=20;
 assert b->'available_flags'='[]' and b->'available_cities'='[]' and b->>'next_cursor'='40';
 assert not exists(select from jsonb_array_elements(a->'items') x join jsonb_array_elements(b->'items') y on x->>'id'=y->>'id');
 badges := public.curator_tab_counts(false,'pune');
 assert badges->>'incomplete'=public.curator_incomplete_ingest(false,'pune')->>'filtered_total';
 assert badges ?& array['room_posts','buddy_posts','reports','testimonials'];
 perform set_config('request.jwt.claims','{"sub":"ba000000-0000-4000-8000-000000000023"}',true);
 begin
   perform public.curator_tab_counts();
   raise exception 'Non-curator could read badges';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
