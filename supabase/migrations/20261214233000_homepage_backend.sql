grant select (listing_id,state,thumbnail_key) on private.room_photos to gjh_catalog_reader;
create policy catalog_attached_photos on private.room_photos for select to gjh_catalog_reader using (state='attached');

create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'cost_complete', private.catalog_cost_complete(entry),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at,
    'charges', case when entry.kind = 'vacancy' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', c.type, 'amount_inr', c.amount_inr, 'state', c.state, 'due', c.due,
        'multiplier_months', c.multiplier_months, 'multiplier_basis', c.multiplier_basis,
        'first_payment_at_signing', c.first_payment_at_signing
      ) order by c.type, c.due, c.id)
      from private.listing_charges as c where c.listing_id = entry.id
    ), '[]') else '[]'::jsonb end,
    'thumbnail_key', case when entry.kind = 'vacancy' then (
      select p.thumbnail_key from private.room_photos p where p.listing_id = entry.id and p.state = 'attached'
    ) end
)
$$;

create or replace function public.listing_detail(p_ref jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  entry private.catalog_entries;
begin
  if jsonb_typeof(p_ref) is distinct from 'object'
    or (p_ref - array['kind','id']) <> '{}'::jsonb
    or coalesce(p_ref->>'kind', '') not in ('vacancy','place')
    or p_ref->>'id' is null
  then raise exception using errcode = '22023', message = 'Invalid catalog reference'; end if;

  select * into entry from private.catalog_entries where kind = p_ref->>'kind' and id = (p_ref->>'id')::uuid;
  if not found then return null; end if;

  return private.catalog_card(entry) || jsonb_build_object(
    'source_url', case when not entry.is_demo and entry.contact_kind = 'source_url' then entry.source_url end,
    'source_access', entry.source_access
  );
end
$$;

-- Carry the unambiguous locality identity into the private projection for per-city counts.
create or replace view private.catalog_entries as
select 'vacancy'::text as kind, v.id, v.title, v.category, v.point, v.precision, v.locality,
  v.rent_inr, v.rent_basis, v.is_demo, v.is_broker, v.bhk, v.pg_sharing, v.gender,
  v.furnishing, v.available_on, v.diet, v.no_smoking, v.no_alcohol,
  v.attached_washroom, v.vibe, v.sort_at, v.contact_kind, v.source_url, v.source_access,
  v.posted_at, v.bumped_at, v.last_confirmed_at, v.locality_id
from private.visible_vacancies as v
union all
select 'place', p.id, p.title, p.category, p.point, p.precision, locality.name,
  null, null, p.is_demo, null, null, null, null, null, null, null, null, null, null, null,
  p.first_seen_at, null, null, null, null, null, null, p.locality_id
from private.properties as p
join private.localities as locality on locality.id = p.locality_id
join private.cities as city on city.id = locality.city_id
where city.slug = 'pune' and city.public_enabled and p.category = 'pg' and p.is_public
  and not exists (select 1 from private.visible_vacancies as v where v.property_id = p.id);

create function public.city_summary()
returns jsonb language sql stable security definer set search_path='' as $$
  with counts as (
    select l.city_id, count(*) as live_count
    from private.catalog_entries e join private.localities l on l.id=e.locality_id
    group by l.city_id
  )
  select jsonb_agg(jsonb_build_object('slug',home.slug,'name',coalesce(c.name,home.name),
    'public_enabled',coalesce(c.public_enabled,false),'live_count',coalesce(counts.live_count,0)) order by home.position)
  from (values (1,'pune','Pune'), (2,'bengaluru','Bengaluru'), (3,'mumbai','Mumbai'),
    (4,'hyderabad','Hyderabad'), (5,'delhi-ncr','Delhi NCR'), (6,'chennai','Chennai')) home(position,slug,name)
  left join private.cities c on c.slug=home.slug left join counts on counts.city_id=c.id
$$;
grant create on schema public to gjh_catalog_reader;
alter function public.city_summary() owner to gjh_catalog_reader;
revoke create on schema public from gjh_catalog_reader;
revoke all on function public.city_summary() from public,anon,authenticated,service_role;
grant execute on function public.city_summary() to anon,authenticated;

create table private.search_buddies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users on delete cascade,
  city_slug text not null default 'pune',
  display_name text not null,
  role_blurb text not null,
  preferred_areas text[] not null,
  budget_min_inr integer check (budget_min_inr >= 0),
  budget_max_inr integer check (budget_max_inr >= budget_min_inr and budget_max_inr >= 0),
  move_in text not null,
  tags text[] not null default '{}',
  gender private.gender,
  contact_channel text check (contact_channel in ('whatsapp','telegram','linkedin','instagram')),
  contact_handle text,
  is_demo boolean not null default false,
  state text not null default 'active' check (state in ('active','closed')),
  expires_at timestamptz not null default now() + interval '30 days',
  created_at timestamptz not null default now(),
  check (is_demo or owner_id is not null),
  check (is_demo or (contact_channel is not null and length(btrim(coalesce(contact_handle,''))) > 0))
);
create index search_buddies_city_idx on private.search_buddies(city_slug,is_demo,created_at desc) where state='active';
create index search_buddies_owner_idx on private.search_buddies(owner_id);
create table private.buddy_connections (
  id uuid primary key default gen_random_uuid(),
  buddy_id uuid not null references private.search_buddies on delete cascade,
  requester_id uuid not null references auth.users on delete cascade,
  intro_note text not null check (length(btrim(intro_note)) between 1 and 500),
  state text not null default 'pending' check (state in ('pending','accepted','declined')),
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  unique (buddy_id,requester_id)
);
alter table private.search_buddies enable row level security;
alter table private.buddy_connections enable row level security;
revoke all on private.search_buddies,private.buddy_connections from public,anon,authenticated,service_role;

create function private.buddy_card(b private.search_buddies, actor uuid, connection_state text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',b.id,'city_slug',b.city_slug,'display_name',b.display_name,'role_blurb',b.role_blurb,
    'preferred_areas',b.preferred_areas,'budget_min_inr',b.budget_min_inr,'budget_max_inr',b.budget_max_inr,
    'move_in',b.move_in,'tags',b.tags,'gender',b.gender,'is_demo',b.is_demo,'created_at',b.created_at,
    'is_owner',coalesce(b.owner_id=actor,false),'connection_state',connection_state)
$$;

create function public.list_search_buddies(p_city text default 'pune')
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(private.buddy_card(b,actor.id,r.state) order by b.is_demo,b.created_at desc,b.id),'[]')
  from private.search_buddies b cross join (select private.hunt_actor() as id) actor
  left join private.buddy_connections r on r.buddy_id=b.id and r.requester_id=actor.id
  where b.city_slug=p_city and b.state='active' and b.expires_at>now()
$$;

create function private.buddy_labels(labels jsonb,min_items integer,max_items integer)
returns text[] language plpgsql immutable set search_path='' as $$
begin
  if jsonb_typeof(labels) is distinct from 'array' then
    raise exception using errcode='22023',message='Expected a list of labels';
  end if;
  if jsonb_array_length(labels) not between min_items and max_items or exists (
    select from jsonb_array_elements(labels) e where jsonb_typeof(e)<>'string' or btrim(e #>> '{}')=''
  ) then raise exception using errcode='22023',message='Invalid area or tag list'; end if;
  return array(select btrim(label) from jsonb_array_elements_text(labels) with ordinality e(label,n) order by n);
end
$$;

create function public.post_search_buddy(p_input jsonb)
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
    or coalesce(p_input->>'contact_channel','') not in ('whatsapp','telegram','linkedin','instagram')
    or length(btrim(p_input->>'contact_handle'))=0
    or (p_input ? 'city_slug' and (jsonb_typeof(p_input->'city_slug')<>'string' or btrim(p_input->>'city_slug')=''))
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

create function public.request_buddy_connect(p_buddy uuid,p_intro text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.hunt_actor();
  item private.buddy_connections;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  perform 1 from private.search_buddies where id=p_buddy and not is_demo and owner_id<>actor
    and state='active' and expires_at>now() for share;
  if not found then raise exception using errcode='PT404',message='Buddy unavailable'; end if;
  if length(btrim(coalesce(p_intro,''))) not between 1 and 500 then
    raise exception using errcode='22023',message='Introduction must be 1 to 500 characters';
  end if;
  insert into private.buddy_connections(buddy_id,requester_id,intro_note) values(p_buddy,actor,btrim(p_intro))
    on conflict(buddy_id,requester_id) do nothing;
  select * into strict item from private.buddy_connections where buddy_id=p_buddy and requester_id=actor;
  return jsonb_build_object('id',item.id,'state',item.state);
end
$$;

create function public.decide_buddy_connect(p_request uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item private.buddy_connections;
begin
  if coalesce(p_decision,'') not in ('accepted','declined') then
    raise exception using errcode='22023',message='Choose accept or decline';
  end if;
  select r.* into item from private.search_buddies b join private.buddy_connections r on r.buddy_id=b.id
    where r.id=p_request and b.owner_id=private.hunt_actor() and not b.is_demo and b.state='active'
      and b.expires_at>now() for share of b for update of r;
  if not found then raise exception using errcode='PT404',message='Request unavailable'; end if;
  if item.state='pending' then
    update private.buddy_connections set state=p_decision,decided_at=clock_timestamp() where id=item.id;
  elsif item.state<>p_decision then
    raise exception using errcode='PT409',message='Request already decided';
  end if;
  return jsonb_build_object('id',item.id,'state',p_decision);
end
$$;

create function public.reveal_buddy_contact(p_buddy uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.hunt_actor();
  accepted_id uuid;
  contact jsonb;
begin
  select r.id,jsonb_build_object('channel',b.contact_channel,'handle',b.contact_handle) into accepted_id,contact
  from private.search_buddies b join private.buddy_connections r on r.buddy_id=b.id
  where b.id=p_buddy and not b.is_demo and b.state='active' and b.expires_at>now()
    and r.requester_id=actor and r.state='accepted' for share of b,r;
  if not found then raise exception using errcode='PT404',message='Contact unavailable'; end if;
  perform private.claim_contact_reveal(actor,p_buddy,accepted_id,now());
  return contact;
end
$$;

create function public.my_search_buddies()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(private.buddy_card(b,b.owner_id,null) || jsonb_build_object(
    'state',b.state,'expires_at',b.expires_at,'requests',(select coalesce(jsonb_agg(
      jsonb_build_object('id',r.id,'state',r.state,'intro_note',r.intro_note,'created_at',r.created_at)
      order by r.created_at,r.id),'[]') from private.buddy_connections r where r.buddy_id=b.id))
    order by b.created_at desc,b.id),'[]')
  from private.search_buddies b where b.owner_id=private.hunt_actor()
$$;

create function public.delete_search_buddy(p_buddy uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  delete from private.search_buddies where id=p_buddy and owner_id=private.hunt_actor();
  return jsonb_build_object('deleted',found);
end
$$;

revoke all on function private.buddy_card(private.search_buddies,uuid,text),private.buddy_labels(jsonb,integer,integer),
  public.list_search_buddies(text),public.post_search_buddy(jsonb),public.request_buddy_connect(uuid,text),
  public.decide_buddy_connect(uuid,text),public.reveal_buddy_contact(uuid),public.my_search_buddies(),
  public.delete_search_buddy(uuid) from public,anon,authenticated,service_role;
grant execute on function public.list_search_buddies(text) to anon,authenticated;
grant execute on function public.post_search_buddy(jsonb),public.request_buddy_connect(uuid,text),
  public.decide_buddy_connect(uuid,text),public.reveal_buddy_contact(uuid),public.my_search_buddies(),
  public.delete_search_buddy(uuid) to authenticated;

insert into private.search_buddies(display_name,role_blurb,preferred_areas,budget_min_inr,budget_max_inr,
  move_in,tags,is_demo,expires_at)
values
  ('Aditi','Designer looking for a quiet two-bedroom flat.',array['Baner','Balewadi','Wakad'],12000,18000,
   'Flexible',array['Quiet home','Hybrid work'],true,now()+interval '180 days'),
  ('Kabir','Starting a new job near EON IT Park.',array['Kharadi','Viman Nagar'],10000,16000,
   'Within a month',array['Early riser','Near transit'],true,now()+interval '180 days'),
  ('Neha','Engineer hoping to share a flat near the office.',array['Hinjewadi','Wakad'],9000,14000,
   'In two weeks',array['Vegetarian','Weekday commute'],true,now()+interval '180 days');

alter table private.connection_requests add column intro_note text
  check (intro_note is null or length(btrim(intro_note)) between 1 and 500);

-- Keep only one PostgREST candidate for a call with just p_listing.
drop function public.request_contact(uuid);
create function public.request_contact(p_listing uuid,p_intro text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  listing_owner uuid;
  item private.connection_requests;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if p_intro is not null and length(btrim(p_intro)) not between 1 and 500 then
    raise exception using errcode='22023',message='Introduction must be 1 to 500 characters';
  end if;
  select l.owner_id into listing_owner from private.listings l where l.id=p_listing for update;
  if listing_owner is null or listing_owner=actor or not exists(
    select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request'
  ) then raise exception using errcode='PT404',message='Listing is unavailable for contact'; end if;

  insert into private.connection_requests(listing_id,seeker_id,intro_note) values(p_listing,actor,btrim(p_intro))
  on conflict(listing_id,seeker_id) do nothing returning * into item;
  if item.id is null then
    select * into strict item from private.connection_requests where listing_id=p_listing and seeker_id=actor;
  end if;
  return jsonb_build_object('id',item.id,'state',item.state);
end
$$;
revoke all on function public.request_contact(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.request_contact(uuid,text) to authenticated;

create or replace function public.my_listings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'state',l.state,'last_confirmed_at',l.last_confirmed_at,
    'expires_at',l.expires_at,'is_live',exists(select 1 from private.visible_vacancies v where v.id=l.id),
    'requests',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'state',r.state,'at',r.created_at,'intro_note',r.intro_note)
      order by r.created_at,r.id),'[]') from private.connection_requests r where r.listing_id=l.id))
    order by l.first_seen_at desc,l.id),'[]')
  from private.listings l where l.source_kind='tenant' and l.owner_id=private.hunt_actor()
$$;

alter table private.waitlist
  drop constraint waitlist_property_type_check,
  drop constraint waitlist_contact_type_contact_key,
  add check (property_type in ('flat','pg','broker')),
  add unique (contact_type,contact,property_type);

create or replace function public.join_waitlist(
  p_ip_digest text,p_city text,p_property text,p_contact_type text,p_contact text
) returns integer language plpgsql security definer set search_path='' as $$
declare
  observed_at numeric := extract(epoch from clock_timestamp());
  window_start_at bigint := floor(observed_at/900)::bigint*900;
  accepted integer;
begin
  if coalesce(p_ip_digest,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_city,'') not in ('pune','bangalore','chennai','delhi','gurgaon','hyderabad','mumbai')
    or coalesce(p_property,'') not in ('flat','pg','broker')
    or coalesce(p_contact_type,'') not in ('email','phone')
    or length(coalesce(p_contact,'')) not between 1 and 254
    or (p_contact_type='phone' and p_contact !~ '^\+[1-9][0-9]{7,14}$')
    or (p_contact_type='email' and
      (p_contact <> lower(btrim(p_contact)) or p_contact !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
  then
    raise exception using errcode='22023',message='Invalid waitlist submission';
  end if;

  -- A bounded sweep prevents expired windows from accumulating during normal traffic.
  with expired as (
    select window_start,ip_digest from private.waitlist_windows
    where window_start<window_start_at
    order by window_start,ip_digest limit 100 for update skip locked
  )
  delete from private.waitlist_windows counters using expired
  where counters.window_start=expired.window_start and counters.ip_digest=expired.ip_digest;

  insert into private.waitlist_windows as counters(window_start,ip_digest,used)
  values(window_start_at,p_ip_digest,1)
  on conflict (window_start,ip_digest) do update set used=counters.used+1 where counters.used<30
  returning used into accepted;

  if accepted is null then
    return least(900,greatest(1,ceil(window_start_at+900-extract(epoch from clock_timestamp()))::integer));
  end if;

  insert into private.waitlist(city,property_type,contact_type,contact)
  values(p_city,p_property,p_contact_type,p_contact)
  on conflict (contact_type,contact,property_type) do nothing;
  return 0;
end
$$;
