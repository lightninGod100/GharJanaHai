create table private.room_publications (
  owner_id uuid not null references auth.users on delete cascade,
  create_key uuid not null,
  listing_id uuid not null references private.listings on delete cascade,
  primary key(owner_id,create_key)
);

create table private.connection_requests (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references private.listings on delete cascade,
  seeker_id uuid not null references auth.users on delete cascade,
  state text not null default 'pending' check(state in ('pending','accepted','declined')),
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  unique(listing_id,seeker_id)
);

create table private.contact_reveal_slots (
  viewer_id uuid not null references auth.users on delete cascade,
  day date not null,
  listing_id uuid not null,
  contact_path_id uuid not null,
  primary key(viewer_id,day,listing_id,contact_path_id)
);

create table private.contact_reveal_audit (
  id bigint generated always as identity primary key,
  viewer_id uuid not null references auth.users on delete cascade,
  listing_id uuid not null,
  contact_path_id uuid not null,
  day date not null,
  revealed_at timestamptz not null
);
create index reveal_audit_viewer_day_idx on private.contact_reveal_audit(viewer_id,day);

alter table private.room_publications enable row level security;
alter table private.connection_requests enable row level security;
alter table private.contact_reveal_slots enable row level security;
alter table private.contact_reveal_audit enable row level security;
revoke all on private.room_publications,private.connection_requests,private.contact_reveal_slots,private.contact_reveal_audit
from public,anon,authenticated,service_role;

-- Shared accounting for authorized handle disclosures. Callers must first establish
-- eligibility for an active path; no handle is accepted or persisted by this helper.
create function private.claim_contact_reveal(p_actor uuid,p_listing uuid,p_path uuid,p_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  local_day date := private.kolkata_day(p_at);
  charge_count integer;
begin
  insert into private.usage_daily(scope,subject,day) values('contact_reveal',p_actor,local_day)
    on conflict do nothing;
  select used into strict charge_count from private.usage_daily
    where scope='contact_reveal' and subject=p_actor and day=local_day for update;
  if not exists(select 1 from private.contact_reveal_slots where viewer_id=p_actor and day=local_day
    and listing_id=p_listing and contact_path_id=p_path) then
    if charge_count>=10 then raise exception using errcode='PT429',message='Daily contact reveal limit reached'; end if;
    insert into private.contact_reveal_slots(viewer_id,day,listing_id,contact_path_id)
      values(p_actor,local_day,p_listing,p_path);
    update private.usage_daily set used=used+1 where scope='contact_reveal' and subject=p_actor and day=local_day;
  end if;
  insert into private.contact_reveal_audit(viewer_id,listing_id,contact_path_id,day,revealed_at)
    values(p_actor,p_listing,p_path,local_day,p_at);
end
$$;
revoke all on function private.claim_contact_reveal(uuid,uuid,uuid,timestamptz)
from public,anon,authenticated,service_role;

create function public.tenant_localities()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,
    'point',case when l.representative_point is not null then
      jsonb_build_array(extensions.st_x(l.representative_point),extensions.st_y(l.representative_point)) end)
    order by l.name),'[]')
  from private.localities l join private.cities c on c.id=l.city_id
  where c.slug='pune' and c.public_enabled and private.hunt_actor() is not null
$$;

create function public.publish_room(p_key uuid,p_review jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  found_id uuid;
  locality uuid;
  destination extensions.geometry;
  safe_charges jsonb;
  method uuid;
  channel text;
  handle text;
  title text;
  pin_precision private.pin_precision;
  verified_at timestamptz := now();
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if p_key is null then raise exception using errcode='22023',message='Publication key required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_key::text,78213));
  select listing_id into found_id from private.room_publications where owner_id=actor and create_key=p_key;
  if found then return jsonb_build_object('id',found_id); end if;

  if jsonb_typeof(p_review) is distinct from 'object' or length(p_review::text)>50000 or
    (p_review - array['title','locality_id','point','precision','charges','contact','diet','vibe','no_smoking',
      'no_alcohol','attached_washroom','gender','furnishing','bhk','available_on']) <> '{}'::jsonb
  then raise exception using errcode='22023',message='Invalid room review'; end if;
  title:=btrim(p_review->>'title');
  channel:=p_review->'contact'->>'channel';
  handle:=btrim(p_review->'contact'->>'handle');
  if coalesce(length(title),0) not between 1 and 180 or coalesce(length(handle),0) not between 1 and 180
    or coalesce(channel,'') not in ('whatsapp','telegram','linkedin','instagram')
    or handle~'[[:cntrl:]]'
  then raise exception using errcode='22023',message='A title and supported contact method are required'; end if;

  select l.id into locality from private.localities l join private.cities c on c.id=l.city_id
    where l.id=(p_review->>'locality_id')::uuid and c.slug='pune' and c.public_enabled;
  destination:=private.hunt_point(p_review->'point');
  if locality is null or destination is null or
     not (extensions.st_x(destination) between 73.59 and 74.16 and extensions.st_y(destination) between 18.35 and 18.76)
  then raise exception using errcode='22023',message='Choose a valid Pune room pin'; end if;
  pin_precision:=coalesce((p_review->>'precision')::private.pin_precision,'approx_area');

  safe_charges:=private.hunt_charges(p_review->'charges');
  if exists(select 1 from jsonb_array_elements(safe_charges) c where c->>'type'='brokerage' and c->>'state'<>'zero')
    or not exists(select 1 from jsonb_array_elements(safe_charges) c where c->>'type'='rent'
      and c->>'state'='amount' and (c->>'amount_inr')::integer>0)
  then raise exception using errcode='22023',message='A positive monthly rent and zero brokerage are required'; end if;

  insert into private.contact_methods(owner_id,channel,handle) values(actor,channel,handle) returning id into method;
  insert into private.listings(owner_id,title,category,source_kind,locality_id,point,precision,rent_basis,
    is_broker,state,posted_at,last_confirmed_at,expires_at,diet,vibe,no_smoking,no_alcohol,attached_washroom,gender,furnishing,bhk,available_on)
  values(actor,title,'room','tenant',locality,destination,pin_precision,'room',false,'published',verified_at,verified_at,
    verified_at+interval '14 days',(p_review->>'diet')::private.diet,(p_review->>'vibe')::private.vibe,
    (p_review->>'no_smoking')::boolean,(p_review->>'no_alcohol')::boolean,(p_review->>'attached_washroom')::boolean,
    (p_review->>'gender')::private.gender,(p_review->>'furnishing')::private.furnishing,
    (p_review->>'bhk')::smallint,(p_review->>'available_on')::date) returning id into found_id;

  insert into private.listing_charges(listing_id,type,state,amount_inr,due,multiplier_months,multiplier_basis,first_payment_at_signing)
  select found_id,c.type::private.charge_type,c.state::private.charge_state,c.amount_inr,c.due::private.charge_due,
    c.multiplier_months,c.multiplier_basis::private.rent_basis,c.first_payment_at_signing
  from jsonb_to_recordset(safe_charges) c(type text,state text,amount_inr integer,due text,multiplier_months numeric,
    multiplier_basis text,first_payment_at_signing boolean)
  where c.type<>'brokerage';
  insert into private.listing_charges(listing_id,type,state,due) values(found_id,'brokerage','zero','signing');
  insert into private.contact_paths(listing_id,kind,contact_method_id,verified_at)
    values(found_id,'tenant_request',method,verified_at);
  insert into private.room_publications(owner_id,create_key,listing_id) values(actor,p_key,found_id);
  return jsonb_build_object('id',found_id);
end
$$;

create function public.request_contact(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  listing_owner uuid;
  item private.connection_requests;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  select l.owner_id into listing_owner from private.listings l where l.id=p_listing for update;
  if listing_owner is null or listing_owner=actor or not exists(
    select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request'
  ) then raise exception using errcode='PT404',message='Listing is unavailable for contact'; end if;

  insert into private.connection_requests(listing_id,seeker_id) values(p_listing,actor)
  on conflict(listing_id,seeker_id) do nothing returning * into item;
  if item.id is null then
    select * into strict item from private.connection_requests where listing_id=p_listing and seeker_id=actor;
  end if;
  return jsonb_build_object('id',item.id,'state',item.state);
end
$$;

create function public.decide_contact(p_request uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid:=private.hunt_actor();
  item private.connection_requests;
  listing_owner uuid;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if coalesce(p_decision,'') not in ('accepted','declined') then
    raise exception using errcode='22023',message='Choose accept or decline';
  end if;
  select * into item from private.connection_requests where id=p_request;
  select owner_id into listing_owner from private.listings where id=item.listing_id for update;
  if listing_owner is distinct from actor or not exists(
    select 1 from private.visible_vacancies where id=item.listing_id and contact_kind='tenant_request'
  ) then raise exception using errcode='PT404',message='Request unavailable'; end if;
  update private.connection_requests set state=p_decision,decided_at=clock_timestamp()
    where id=p_request and state='pending' returning * into item;
  if item.id is null then
    select * into item from private.connection_requests where id=p_request;
    if item.state is distinct from p_decision then raise exception using errcode='PT409',message='Request already decided'; end if;
  end if;
  return jsonb_build_object('id',item.id,'state',item.state);
end
$$;

create function public.contact_state(p_listing uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('is_owner',l.owner_id=private.hunt_actor(),'state',r.state)
  from private.visible_vacancies l
  left join private.connection_requests r on r.listing_id=l.id and r.seeker_id=private.hunt_actor()
  where l.id=p_listing and l.contact_kind='tenant_request' and private.hunt_actor() is not null
$$;

create function public.reveal_contact(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid:=private.hunt_actor();
  live private.listings;
  path_id uuid;
  channel text;
  contact_handle text;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  select * into live from private.listings where id=p_listing for update;
  if live.owner_id=actor or not exists(
    select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request'
  ) or not exists(
    select 1 from private.connection_requests where listing_id=p_listing and seeker_id=actor and state='accepted'
  ) then raise exception using errcode='PT404',message='Contact is unavailable'; end if;
  select p.id,m.channel,m.handle into path_id,channel,contact_handle
  from private.contact_paths p join private.contact_methods m on m.id=p.contact_method_id
  where p.listing_id=p_listing and p.kind='tenant_request' and p.revoked_at is null and p.verified_at<=now()
    and m.owner_id=live.owner_id and m.revoked_at is null
  order by p.verified_at desc,p.id limit 1 for update of p,m;
  if path_id is null then raise exception using errcode='PT404',message='Contact is unavailable'; end if;
  perform private.claim_contact_reveal(actor,p_listing,path_id,now());
  return jsonb_build_object('channel',channel,'handle',contact_handle);
end
$$;

create function public.my_listings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'title',l.title,'state',l.state,'last_confirmed_at',l.last_confirmed_at,
    'expires_at',l.expires_at,'is_live',exists(select 1 from private.visible_vacancies v where v.id=l.id),
    'requests',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'state',r.state,'at',r.created_at)
      order by r.created_at,r.id),'[]') from private.connection_requests r where r.listing_id=l.id))
    order by l.first_seen_at desc,l.id),'[]')
  from private.listings l where l.source_kind='tenant' and l.owner_id=private.hunt_actor()
$$;

create function public.manage_room(p_listing uuid,p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid:=private.hunt_actor();
  item private.listings;
  changed_at timestamptz:=now();
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  select * into item from private.listings where id=p_listing and owner_id=actor and source_kind='tenant' for update;
  if not found then raise exception using errcode='PT404',message='Owned listing unavailable'; end if;
  if p_action='reconfirm' then
    if not exists(select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request') then
      raise exception using errcode='PT409',message='Only an active room can be reconfirmed';
    end if;
    update private.listings set last_confirmed_at=changed_at,expires_at=changed_at+interval '14 days'
      where id=p_listing returning * into item;
  elsif p_action in ('taken','unpublish','withdraw_contact') then
    if p_action='withdraw_contact' then
      update private.contact_methods m set revoked_at=changed_at where revoked_at is null and owner_id=actor
        and exists(select 1 from private.contact_paths p where p.contact_method_id=m.id and p.listing_id=p_listing);
    end if;
    update private.contact_paths set revoked_at=coalesce(revoked_at,changed_at)
      where listing_id=p_listing and kind='tenant_request';
    update private.listings set state=case when p_action='taken' then 'taken' else 'unpublished' end
      where id=p_listing returning * into item;
  else raise exception using errcode='22023',message='Unsupported room action';
  end if;
  return jsonb_build_object('id',item.id,'state',item.state,'last_confirmed_at',item.last_confirmed_at,'expires_at',item.expires_at);
end
$$;

revoke all on function public.tenant_localities(),public.publish_room(uuid,jsonb),public.request_contact(uuid),
public.decide_contact(uuid,text),public.contact_state(uuid),public.reveal_contact(uuid),public.my_listings(),public.manage_room(uuid,text)
from public,anon,authenticated,service_role;
grant execute on function public.tenant_localities(),public.publish_room(uuid,jsonb),public.request_contact(uuid),
public.decide_contact(uuid,text),public.contact_state(uuid),public.reveal_contact(uuid),public.my_listings(),public.manage_room(uuid,text)
to authenticated;
