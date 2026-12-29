create or replace function public.publish_room(p_key uuid,p_review jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  found_id uuid;
  locality uuid;
  destination extensions.geometry;
  safe_charges jsonb;
  has_brokerage_fee boolean;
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

  -- Validates explicit amounts as nonnegative integers.
  safe_charges:=private.hunt_charges(p_review->'charges');
  if exists (
    select 1 from jsonb_array_elements(safe_charges) c
    where c->>'type' = 'brokerage' and (
      c->>'state' not in ('zero', 'amount')
      or (c->>'state' = 'amount' and c->>'amount_inr' is null)
    )
  ) then raise exception using errcode='22023',message='Brokerage must be zero or a nonnegative amount'; end if;

  if not exists(select 1 from jsonb_array_elements(safe_charges) c where c->>'type'='rent'
      and c->>'state'='amount' and (c->>'amount_inr')::integer>0)
  then raise exception using errcode='22023',message='A positive monthly rent is required'; end if;

  has_brokerage_fee := exists (
    select 1 from jsonb_array_elements(safe_charges) c
    where c->>'type' = 'brokerage'
      and c->>'state' = 'amount'
      and (c->>'amount_inr')::integer > 0
  );

  insert into private.contact_methods(owner_id,channel,handle) values(actor,channel,handle) returning id into method;
  insert into private.listings(owner_id,title,category,source_kind,locality_id,point,precision,rent_basis,
    is_broker,state,posted_at,last_confirmed_at,expires_at,diet,vibe,no_smoking,no_alcohol,attached_washroom,gender,furnishing,bhk,available_on)
  values(actor,title,'room','tenant',locality,destination,pin_precision,'room',has_brokerage_fee,'pending_review',null,null,
    null,(p_review->>'diet')::private.diet,(p_review->>'vibe')::private.vibe,
    (p_review->>'no_smoking')::boolean,(p_review->>'no_alcohol')::boolean,(p_review->>'attached_washroom')::boolean,
    (p_review->>'gender')::private.gender,(p_review->>'furnishing')::private.furnishing,
    (p_review->>'bhk')::smallint,(p_review->>'available_on')::date) returning id into found_id;

  insert into private.listing_charges(listing_id,type,state,amount_inr,due,multiplier_months,multiplier_basis,first_payment_at_signing)
  select found_id,c.type::private.charge_type,c.state::private.charge_state,c.amount_inr,c.due::private.charge_due,
    c.multiplier_months,c.multiplier_basis::private.rent_basis,c.first_payment_at_signing
  from jsonb_to_recordset(safe_charges) c(type text,state text,amount_inr integer,due text,multiplier_months numeric,
    multiplier_basis text,first_payment_at_signing boolean);
  if not exists (select 1 from jsonb_array_elements(safe_charges) c where c->>'type' = 'brokerage') then
    insert into private.listing_charges(listing_id,type,state,due) values(found_id,'brokerage','zero','signing');
  end if;
  insert into private.contact_paths(listing_id,kind,contact_method_id,verified_at)
    values(found_id,'tenant_request',method,verified_at);
  insert into private.room_publications(owner_id,create_key,listing_id) values(actor,p_key,found_id);
  return jsonb_build_object('id',found_id);
end
$$;
