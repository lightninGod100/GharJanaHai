\set ON_ERROR_STOP on
begin;

insert into private.ingest_sources (city_id, kind, handle, label)
select id, 'chrome_push', 'buddies_fixture_' || slug, 'Buddies fixture'
from private.cities where slug in ('pune','bengaluru','hyderabad','mumbai','chennai','delhi_ncr');

insert into private.ingest_items (source_id,external_id,canonical_url,raw_text,stage,extraction,locality_id,flags,purge_after)
select s.id, f.kind, 'https://www.reddit.com/r/rentals/comments/buddy' || replace(c.slug,'_','') || f.kind,
  case f.kind when 'team' then 'Let us house-hunt together' when 'spam' then 'Join on below' else 'Looking for a room' end,
  'rejected_intent', jsonb_build_object('post_intent','wanted_seeker','locality',
    case when f.kind='unmatched' then 'Unknown district' when f.kind='room' then null else lower(l.name) end),
  case when f.kind='room' then l.id end,
  case when f.kind='flagged' then array['unsafe'] else '{}'::text[] end,
  case when f.kind='expired' then now() - interval '1 day' else now() + interval '10 days' end
from private.ingest_sources s join private.cities c on s.city_id=c.id
cross join lateral (select id,name from private.localities where city_id=c.id order by name limit 1) l
cross join (values ('team'),('room'),('spam'),('unmatched'),('flagged'),('expired')) f(kind)
where s.handle='buddies_fixture_' || c.slug;

\ir ../../supabase/migrations/20261225030000_six_city_search_buddies_and_seeker_mode.sql

create temporary table backfilled_buddies as
select id, source_url, seeker_mode from private.search_buddies
where source_url like 'https://www.reddit.com/r/rentals/comments/buddy%';

\ir ../../supabase/migrations/20261225030000_six_city_search_buddies_and_seeker_mode.sql

do $$
begin
  assert (select count(*) from backfilled_buddies) = 12, 'two eligible rows per city';
  assert (select count(*) from private.search_buddies where source_url like 'https://www.reddit.com/r/rentals/comments/buddy%') = 12,
    'backfill replay must not create duplicates';
  assert not exists (select from backfilled_buddies f left join private.search_buddies b using (id)
    where b.id is null or b.source_url <> f.source_url or b.seeker_mode <> f.seeker_mode), 'backfill replay must retain row identity';
end
$$;

set local role anon;
do $$
declare
  city text;
  fixture_count integer;
begin
  foreach city in array array['pune','bengaluru','hyderabad','mumbai','chennai','delhi_ncr'] loop
    select count(*) into fixture_count from jsonb_array_elements(public.list_search_buddies(city)) row
    where row->>'source_url' like 'https://www.reddit.com/r/rentals/comments/buddy%' and row->>'city_slug'=city;
    assert fixture_count = 2, city;
  end loop;
  assert public.list_search_buddies()=public.list_search_buddies('pune');
  assert (select count(*) from jsonb_array_elements(public.list_search_buddies('all')) row
    where row->>'source_url' like 'https://www.reddit.com/r/rentals/comments/buddy%')=12;
  assert (select count(*) from jsonb_array_elements(public.list_search_buddies('all','team_up')) row
    where row->>'source_url' like 'https://www.reddit.com/r/rentals/comments/buddy%team' and row->>'seeker_mode'='team_up')=6;
  assert (select count(*) from jsonb_array_elements(public.list_search_buddies('all','room_seeker')) row
    where row->>'source_url' like 'https://www.reddit.com/r/rentals/comments/buddy%room' and row->>'seeker_mode'='room_seeker')=6;
  assert public.list_search_buddies('all','')=public.list_search_buddies('all',null);
  assert not has_function_privilege('anon','public.upsert_ingested_buddy(jsonb)','execute');
  assert not has_function_privilege('anon','public.post_search_buddy(jsonb)','execute');
  begin
    perform public.list_search_buddies('all','invalid');
    raise exception 'accepted an invalid mode';
  exception when invalid_parameter_value then null;
  end;
end
$$;
reset role;

insert into auth.users(id) values ('ba000000-0000-4000-8000-000000000002');
set local request.jwt.claims = '{"sub":"ba000000-0000-4000-8000-000000000002"}';
set local role authenticated;
do $$
declare
  input jsonb := '{"city_slug":"chennai","display_name":"SQL test owner","role_blurb":"Working near Adyar",
    "preferred_areas":["Adyar"],"move_in":"Flexible","contact_channel":"telegram","contact_handle":"@fixture"}';
  posted text;
begin
  posted := public.post_search_buddy(input || '{"seeker_mode":"room_seeker"}')->>'id';
  assert exists (select from jsonb_array_elements(public.list_search_buddies('chennai','room_seeker')) row
    where row->>'id'=posted and (row->>'is_owner')::boolean and not (row ? 'contact_handle'));
  posted := public.post_search_buddy(input)->>'id';
  assert exists (select from jsonb_array_elements(public.list_search_buddies('chennai','team_up')) row where row->>'id'=posted);
end
$$;
reset role;

set local role service_role;
do $$
declare
  city text;
  input jsonb := '{"display_name":"SQL fixture seeker","role_blurb":"Looking for a room","preferred_areas":["Central"],"move_in":"Flexible"}';
  posted jsonb;
begin
  foreach city in array array['bengaluru','hyderabad','mumbai','chennai','delhi_ncr'] loop
    posted := public.upsert_ingested_buddy(input || jsonb_build_object('city_slug',city,
      'source_url','https://www.reddit.com/r/rentals/comments/upsert' || replace(city,'_','')));
    assert (posted->>'created')::boolean, city;
  end loop;
  posted := public.upsert_ingested_buddy(input || '{"city_slug":"mumbai","seeker_mode":"team_up",
    "source_url":"https://www.reddit.com/r/rentals/comments/upsertteam"}');
  assert (posted->>'created')::boolean;
end
$$;
reset role;

do $$
begin
  assert (select count(*) from private.search_buddies where seeker_mode='room_seeker'
    and source_url like 'https://www.reddit.com/r/rentals/comments/upsert%')=5;
  assert (select seeker_mode from private.search_buddies
    where source_url='https://www.reddit.com/r/rentals/comments/upsertteam')='team_up';
end
$$;
rollback;