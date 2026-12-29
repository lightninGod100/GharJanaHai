alter table private.listings
  drop constraint listings_state_check,
  add constraint listings_state_check
    check (state in ('draft', 'published', 'taken', 'unpublished', 'pending_review', 'rejected'));

alter table private.search_buddies
  drop constraint search_buddies_state_check,
  add constraint search_buddies_state_check
    check (state in ('active', 'closed', 'pending_review', 'rejected'));

create or replace function public.publish_room(p_key uuid,p_review jsonb)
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
  values(actor,title,'room','tenant',locality,destination,pin_precision,'room',false,'pending_review',null,null,
    null,(p_review->>'diet')::private.diet,(p_review->>'vibe')::private.vibe,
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

create or replace function public.post_search_buddy(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.hunt_actor();
  new_id uuid;
  mode text := coalesce(p_input->>'seeker_mode', 'team_up');
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if jsonb_typeof(p_input) is distinct from 'object' or
    (p_input-array['display_name','city_slug','role_blurb','preferred_areas','budget_min_inr','budget_max_inr',
      'move_in','tags','gender','contact_channel','contact_handle','seeker_mode']) <> '{}'::jsonb
  then raise exception using errcode='22023',message='Invalid buddy profile'; end if;

  if mode not in ('team_up', 'room_seeker')
    or exists (select from unnest(array['display_name','role_blurb','move_in','contact_handle']) k
       where jsonb_typeof(p_input->k) is distinct from 'string')
    or length(btrim(p_input->>'display_name')) not between 1 and 80
    or length(btrim(p_input->>'role_blurb')) not between 1 and 120
    or length(btrim(p_input->>'move_in')) not between 1 and 40
    or coalesce(p_input->>'contact_channel','') not in ('whatsapp','telegram','phone')
    or length(btrim(p_input->>'contact_handle')) not between 1 and 120
    or (p_input ? 'city_slug' and (jsonb_typeof(p_input->'city_slug')<>'string' or length(btrim(p_input->>'city_slug')) not between 1 and 40))
    or exists (select from unnest(array['budget_min_inr','budget_max_inr']) k where p_input->>k is not null
       and (jsonb_typeof(p_input->k)<>'number' or (p_input->>k) !~ '^[0-9]+$'))
  then raise exception using errcode='22023',message='Invalid buddy details'; end if;

  insert into private.search_buddies(owner_id,city_slug,display_name,role_blurb,preferred_areas,budget_min_inr,
    budget_max_inr,move_in,tags,gender,contact_channel,contact_handle,seeker_mode,state)
  values(actor,coalesce(btrim(p_input->>'city_slug'),'pune'),btrim(p_input->>'display_name'),btrim(p_input->>'role_blurb'),
    private.buddy_labels(p_input->'preferred_areas',1,6),(p_input->>'budget_min_inr')::integer,
    (p_input->>'budget_max_inr')::integer,btrim(p_input->>'move_in'),private.buddy_labels(coalesce(p_input->'tags','[]'),0,5),
    (p_input->>'gender')::private.gender,p_input->>'contact_channel',btrim(p_input->>'contact_handle'),mode,'pending_review')
  returning id into new_id;
  return jsonb_build_object('id',new_id);
end
$$;

-- Let owners attach photos during review. Public photo selection still requires a visible vacancy.
create or replace function public.reserve_room_photo(p_listing uuid,p_thumbnail_hash text,p_detail_hash text,p_mime text,p_consent boolean,p_position smallint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 item private.room_photos;
 listing_state text;
 new_id uuid:=gen_random_uuid();
 ext text;
 acquired boolean:=false;
begin
 if p_position is null or p_position not between 0 and 3 then raise exception using errcode='22023',message='Invalid photo position'; end if;
 if not coalesce(p_consent,false) then raise exception using errcode='22023',message='Public photo permission required'; end if;
 if coalesce(p_thumbnail_hash,'')!~'^[0-9a-f]{64}$' or coalesce(p_detail_hash,'')!~'^[0-9a-f]{64}$'
   or coalesce(p_mime,'') not in ('image/jpeg','image/webp') then
   raise exception using errcode='22023',message='Invalid photo variants';
 end if;
 select state into listing_state from private.listings where id=p_listing and owner_id=actor and source_kind='tenant' for update;
 if not found or (listing_state <> 'pending_review' and not exists(
   select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request'
 ))
 then raise exception using errcode='PT404',message='Pending or active owned room required'; end if;

 select * into item from private.room_photos where listing_id=p_listing and position=p_position and thumbnail_hash=p_thumbnail_hash and detail_hash=p_detail_hash
 and (state='attached' or (state='reserved' and reserved_until>now())) order by reserved_until desc limit 1;
 if not found then
   ext:=case when p_mime='image/webp' then '.webp' else '.jpg' end;
   insert into private.room_photos(id,listing_id,owner_id,thumbnail_key,detail_key,thumbnail_hash,detail_hash,position)
   values(new_id,p_listing,actor,p_listing||'/'||new_id||'/thumb-'||p_thumbnail_hash||ext,
     p_listing||'/'||new_id||'/detail-'||p_detail_hash||ext,p_thumbnail_hash,p_detail_hash,p_position)
   returning * into item;
   acquired:=true;
 end if;
 return jsonb_build_object('id',item.id,'state',item.state,'acquired',acquired,'thumbnail_key',item.thumbnail_key,'detail_key',item.detail_key);
end
$$;

create or replace function public.seal_room_photo(p_listing uuid,p_reservation uuid,p_owner uuid,p_position smallint default 0)
returns boolean language plpgsql security definer set search_path='' as $$
declare item private.room_photos;
 listing_state text;
begin
 if p_position is null or p_position not between 0 and 3 then raise exception using errcode='22023',message='Invalid photo position'; end if;
 select state into listing_state from private.listings where id=p_listing and owner_id=p_owner and source_kind='tenant' for update;
 if not found or (listing_state <> 'pending_review' and not exists(
   select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request'
 )) then return false; end if;
 select * into item from private.room_photos where id=p_reservation and listing_id=p_listing and owner_id=p_owner and position=p_position for update;
 if not found or (item.state='reserved' and item.reserved_until<=now()) or item.state='withdrawn' then return false; end if;
 if item.state='attached' then return true; end if;
 update private.room_photos set state='withdrawn',reserved_until=now()
 where listing_id=p_listing and position=p_position and state='attached';
 update private.room_photos set state='attached' where id=p_reservation;
 return true;
end
$$;

create or replace function private.takedown_room_media()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
   update private.room_photos set reserved_until=case when state='attached' then now() else reserved_until end,state='withdrawn'
   where listing_id=old.id and state in ('reserved','attached');
   return old;
 end if;
 if old.state in ('published','pending_review') and new.state in ('unpublished','taken','rejected') then
   update private.room_photos set reserved_until=case when state='attached' then now() else reserved_until end,state='withdrawn'
   where listing_id=new.id and state in ('reserved','attached');
 end if;
 return new;
end
$$;

-- Keep attached photos available while their submission waits for a decision.
create or replace function public.claim_expired_photo_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  batch jsonb;
  lease uuid := gen_random_uuid();
begin
  update private.room_photos p set state = 'withdrawn', reserved_until = now()
  where p.state = 'attached' and not exists (
    select 1 from private.listings l
    where l.id = p.listing_id and (l.state in ('published', 'pending_review') or l.expires_at <= now())
  );

  with candidates as (
    select p.id from private.room_photos p
    where p.state = 'withdrawn' and cleaned_at is null and reserved_until <= now()
      and (cleanup_until is null or cleanup_until <= now())
      and not exists (
        select 1 from private.listings l where l.id = p.listing_id and l.expires_at <= now()
      )
    order by reserved_until, id limit 20 for update skip locked
  ), pending as (
    update private.room_photos p set cleanup_lease = lease, cleanup_until = now() + interval '12 seconds'
    from candidates c where p.id = c.id returning p.thumbnail_key, p.detail_key
  )
  select coalesce(jsonb_agg(jsonb_build_array(thumbnail_key, detail_key)), '[]') into batch from pending;
  return jsonb_build_object('lease', lease, 'batch', batch);
end
$$;

create function public.curator_list_room_posts()
returns table (
  id uuid, title text, city_slug text, city_name text, locality text, state text,
  rent_inr integer, charges jsonb, bhk smallint, furnishing text, gender text,
  attached_washroom boolean, available_on date, contact_channel text,
  created_at timestamptz, expires_at timestamptz, thumbnail_key text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;

  return query
  select l.id, l.title, c.slug, c.name, loc.name, l.state, costs.rent_inr, costs.charges,
    l.bhk, l.furnishing::text, l.gender::text, l.attached_washroom, l.available_on,
    contact.channel, l.first_seen_at, l.expires_at, photo.thumbnail_key
  from private.listings l
  join private.localities loc on loc.id = l.locality_id
  join private.cities c on c.id = loc.city_id
  cross join lateral (
    select max(ch.amount_inr) filter (where ch.type = 'rent' and ch.state = 'amount') as rent_inr,
      coalesce(jsonb_agg(jsonb_build_object(
        'type', ch.type, 'state', ch.state, 'amount_inr', ch.amount_inr, 'due', ch.due,
        'multiplier_months', ch.multiplier_months, 'multiplier_basis', ch.multiplier_basis,
        'first_payment_at_signing', ch.first_payment_at_signing
      ) order by ch.type, ch.due, ch.id), '[]'::jsonb) as charges
    from private.listing_charges ch
    where ch.listing_id = l.id
  ) costs
  left join lateral (
    select m.channel
    from private.contact_paths p
    join private.contact_methods m on m.id = p.contact_method_id
    where p.listing_id = l.id and p.kind = 'tenant_request'
    order by p.verified_at desc, p.id
    limit 1
  ) contact on true
  left join lateral (
    select p.thumbnail_key
    from private.room_photos p
    where p.listing_id = l.id and p.state = 'attached' and p.moderation_status = 'approved'
    order by p.position, p.id
    limit 1
  ) photo on true
  where l.source_kind = 'tenant'
  order by (l.state = 'pending_review') desc, l.first_seen_at desc, l.id desc;
end
$$;

create function public.curator_review_room_post(p_id uuid, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception using errcode = '22023', message = 'Invalid review decision';
  end if;

  update private.listings l
  set state = case when p_decision = 'approve' then 'published' else 'rejected' end,
      posted_at = case when p_decision = 'approve' then now() else l.posted_at end,
      last_confirmed_at = case when p_decision = 'approve' then now() else l.last_confirmed_at end,
      expires_at = case when p_decision = 'approve' then now() + interval '30 days' else l.expires_at end
  where l.id = p_id and l.source_kind = 'tenant' and l.state = 'pending_review';
  if not found then
    raise exception using errcode = 'PT409', message = 'This room post is no longer pending review.';
  end if;
end
$$;

create function public.curator_list_buddy_posts()
returns table (
  id uuid, city_slug text, seeker_mode text, display_name text, role_blurb text,
  preferred_areas text[], budget_min_inr integer, budget_max_inr integer,
  move_in text, tags text[], gender text, state text, created_at timestamptz, expires_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;

  return query
  select b.id, b.city_slug, b.seeker_mode, b.display_name, b.role_blurb, b.preferred_areas,
    b.budget_min_inr, b.budget_max_inr, b.move_in, b.tags, b.gender::text, b.state, b.created_at, b.expires_at
  from private.search_buddies b
  where b.owner_id is not null and not b.is_demo
  order by (b.state = 'pending_review') desc, b.created_at desc, b.id desc;
end
$$;

create function public.curator_review_buddy_post(p_id uuid, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception using errcode = '22023', message = 'Invalid review decision';
  end if;

  update private.search_buddies b
  set state = case when p_decision = 'approve' then 'active' else 'rejected' end,
      expires_at = case when p_decision = 'approve' then now() + interval '21 days' else b.expires_at end
  where b.id = p_id and b.owner_id is not null and not b.is_demo and b.state = 'pending_review';
  if not found then
    raise exception using errcode = 'PT409', message = 'This buddy post is no longer pending review.';
  end if;
end
$$;

revoke all on function public.curator_list_room_posts(), public.curator_review_room_post(uuid, text),
  public.curator_list_buddy_posts(), public.curator_review_buddy_post(uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.curator_list_room_posts(), public.curator_review_room_post(uuid, text),
  public.curator_list_buddy_posts(), public.curator_review_buddy_post(uuid, text)
  to authenticated;
