-- Replacing the existing definitions preserves their ownership and grants.
create or replace function private.review_share_implementation(p_request uuid,p_action text,p_evidence jsonb,actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 item private.share_requests;
 source_kind text;
 post_date date;
 post_time timestamptz;
 confirm_date date;
 verified_url text;
 channel text;
 handle text;
 expiry timestamptz;
 listing uuid;
 today date:=private.kolkata_day(now());
begin
 if p_action='revoke' then
   select listing_id into listing from private.share_requests where id=p_request;
   if listing is null then raise exception using errcode='PT404',message='Published review item unavailable'; end if;
   perform 1 from private.listings where id=listing for update;
 end if;
 select * into item from private.share_requests where id=p_request for update;
 if not found or item.state='private' then raise exception using errcode='PT404',message='Review item unavailable'; end if;

 if p_action='needs_changes' and item.state='pending' then
   update private.share_requests set state='needs_changes',reason=left(nullif(btrim(p_evidence->>'reason'),''),500),
     reviewed_at=now(),reviewed_by=actor where id=p_request;
   return jsonb_build_object('id',p_request,'state','needs_changes');
 end if;
 if p_action='revoke' and item.listing_id is not null then
   if item.listing_id is distinct from listing then
     raise exception using errcode='PT409',message='The published review item changed';
   end if;
   perform private.hide_curated_listing(item.listing_id,'unpublished');
   return jsonb_build_object('id',p_request,'state','revoked');
 end if;
 if p_action='approve' and item.state='approved' then
   return jsonb_build_object('id',p_request,'state','approved','listing_id',item.listing_id,
     'expires_at',(select expires_at from private.listings where id=item.listing_id));
 end if;
 if p_action is distinct from 'approve' or item.state<>'pending' or jsonb_typeof(p_evidence) is distinct from 'object'
 then raise exception using errcode='22023',message='Pending review and verification are required'; end if;

 source_kind:=p_evidence->>'kind';
 post_date:=(item.preview->>'posted_on')::date;
 confirm_date:=(p_evidence->>'confirmed_on')::date;
 if (post_date is null and confirm_date is null) or post_date>today or confirm_date>today
   or greatest(post_date,confirm_date)<today-29 then
   raise exception using errcode='22023',message='Supply a recent, dated availability confirmation';
 end if;
 -- Ingest keeps an exact timestamp when available. Manual reviews supply Kolkata dates.
 select i.posted_at into post_time from private.ingest_items i
   where i.id=item.ingest_item_id and private.kolkata_day(i.posted_at)=post_date;
 post_time:=coalesce(post_time,post_date::timestamp at time zone 'Asia/Kolkata');
 expiry:=greatest(post_time,confirm_date::timestamp at time zone 'Asia/Kolkata')+interval '30 days';
 if source_kind='source_url' then
   verified_url:=p_evidence->>'url';
   if not private.usable_post_url(verified_url) or p_evidence->'verified' is distinct from 'true'::jsonb
   then raise exception using errcode='22023',message='Verify a specific accessible source post with a contact route'; end if;
   perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(verified_url,'/')),93412));
   if exists(select 1 from private.visible_vacancies v where lower(rtrim(v.source_url,'/'))=lower(rtrim(verified_url,'/'))) then
     raise exception using errcode='PT409',message='This source post already has an active vacancy';
   end if;
 elsif source_kind='poster_permission' then
   channel:=p_evidence->>'channel';
   handle:=btrim(p_evidence->>'handle');
   if coalesce(channel,'') not in ('whatsapp','telegram','linkedin','instagram') or coalesce(length(handle),0) not between 1 and 180
    or handle~'[[:cntrl:]]' or length(coalesce(btrim(p_evidence->>'permission'),'')) not between 8 and 500
   then raise exception using errcode='22023',message='Document explicit permission for the exact contact'; end if;
 else raise exception using errcode='22023',message='A verified contact path is required';
 end if;

 insert into private.listings(property_id,title,category,source_kind,locality_id,point,precision,rent_basis,
  is_broker,state,posted_at,last_confirmed_at,expires_at,bhk,pg_sharing,gender,furnishing,
  available_on,diet,no_smoking,no_alcohol,attached_washroom,vibe)
 values((item.preview->>'property_id')::uuid,item.preview->>'title',(item.preview->>'category')::private.catalog_category,
   case when item.lead_id is null then 'curated' else 'shared' end,(item.preview->>'locality_id')::uuid,
   private.hunt_point(item.preview->'point'),coalesce((item.preview->>'precision')::private.pin_precision,'approx_area'),
   (item.preview->>'rent_basis')::private.rent_basis,(item.preview->>'broker_hint')::boolean,'published',
   post_time,confirm_date::timestamp at time zone 'Asia/Kolkata',expiry,
   (item.preview->>'bhk')::numeric::smallint,(item.preview->>'pg_sharing')::numeric::smallint,
   (item.preview->>'gender')::private.gender,(item.preview->>'furnishing')::private.furnishing,
   (item.preview->>'available_on')::date,(item.preview->>'diet')::private.diet,
   (item.preview->>'no_smoking')::boolean,(item.preview->>'no_alcohol')::boolean,
   (item.preview->>'attached_washroom')::boolean,(item.preview->>'vibe')::private.vibe)
 returning id into listing;

 insert into private.listing_charges(listing_id,type,state,amount_inr,due,multiplier_months,multiplier_basis,first_payment_at_signing)
 select listing,x.type::private.charge_type,x.state::private.charge_state,x.amount_inr,x.due::private.charge_due,
  x.multiplier_months,x.multiplier_basis::private.rent_basis,x.first_payment_at_signing
 from jsonb_to_recordset(coalesce(item.preview->'charges','[]')) x(type text,state text,amount_inr integer,due text,
  multiplier_months numeric,multiplier_basis text,first_payment_at_signing boolean);
 insert into private.contact_paths(listing_id,kind,source_url,source_access,poster_contact,poster_channel,
   permission_evidence,verified_by,verified_at)
 values(listing,source_kind::private.contact_kind,verified_url,case when verified_url is not null then left(p_evidence->>'access',120) end,
   handle,channel,case when handle is not null then btrim(p_evidence->>'permission') end,actor,now());

 update private.share_requests set state='approved',listing_id=listing,reviewed_by=actor,reviewed_at=now() where id=p_request;
 return jsonb_build_object('id',p_request,'state','approved','listing_id',listing,'expires_at',expiry);
end
$$;

create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or cardinality(item.flags) <> 0
    or item.share_request_id is null or item.posted_at is null or item.posted_at > now()
    or item.posted_at < now() - interval '29 days'
    or (p_rechecked_date is null and (not item.would_auto_publish or item.seen_at < now() - interval '15 minutes'))
    or (p_rechecked_date is not null and (p_rechecked_date > now() or p_rechecked_date < now() - interval '29 days'
      or private.kolkata_day(p_rechecked_date) <> private.kolkata_day(item.posted_at)))
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.paused_reason is null
    and (source.enabled or (item.run_id is null and p_rechecked_date is null and (
      (source.kind = 'chrome_push' and source.handle = 'fb_chrome_pune')
      or (source.kind = 'wa_export' and source.handle = 'wa_channel_pune')
      or (source.kind = 'reddit_api' and source.handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
    )))
    and source.kind in ('portal_search','reddit_api','tg_channel','wa_export','chrome_push');
  if not found then return null; end if;

  perform 1 from private.share_requests request where request.id=item.share_request_id
    and request.ingest_item_id=item.id and request.state='pending' and cardinality(request.flags)=0
    and request.preview->>'source_url'=item.canonical_url
    and (request.preview->>'posted_on')::date=private.kolkata_day(item.posted_at)
    and exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000)
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;

create or replace function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      (s.kind in ('tg_channel','reddit_api') or (s.handle='nextflat_pune' and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
      (select min((charge->>'amount_inr')::integer) from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly') as rent
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    join private.share_requests request on request.id=i.share_request_id and request.ingest_item_id=i.id
    join private.ingest_runs run on run.id=i.run_id and run.source_id=i.source_id
    where s.handle=p_handle and s.enabled and s.paused_reason is null
      and i.stage='queued' and request.state='pending' and cardinality(i.flags)=0 and cardinality(request.flags)=0
      and i.posted_at between now()-interval '29 days' and now()
      and i.raw_text is not null and i.locality_id is not null and i.canonical_url=request.preview->>'source_url'
      and private.usable_post_url(i.canonical_url) and (p_after is null or i.id>p_after)
    order by i.id limit 8
  ) candidate;
$$;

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
  values(actor,title,'room','tenant',locality,destination,pin_precision,'room',false,'published',verified_at,verified_at,
    verified_at+interval '30 days',(p_review->>'diet')::private.diet,(p_review->>'vibe')::private.vibe,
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

create or replace function public.manage_room(p_listing uuid,p_action text)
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
    update private.listings set last_confirmed_at=changed_at,expires_at=changed_at+interval '30 days'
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

create or replace function public.curator_listing_action(p_listing uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); item private.listings; changed timestamptz:=now();
begin
 select * into item from private.listings where id=p_listing for update;
 if not found or (not private.is_curator(actor) and (actor is null or item.owner_id is distinct from actor)) then
   raise exception using errcode='PT404',message='Listing unavailable for management';
 end if;
 if p_action='withdraw' then
   perform private.hide_curated_listing(p_listing,'unpublished');
   item.state:='unpublished';
 elsif not exists(select 1 from private.visible_vacancies where id=p_listing) then
   raise exception using errcode='PT409',message='Only an active room may be renewed';
 elsif p_action='bump' then
   update private.listings set bumped_at=changed where id=p_listing returning * into item;
 elsif p_action='reconfirm' then
   update private.listings set last_confirmed_at=changed,expires_at=changed+interval '30 days'
     where id=p_listing returning * into item;
 else raise exception using errcode='22023',message='Unsupported listing action'; end if;
 return jsonb_build_object('id',item.id,'state',item.state,'bumped_at',item.bumped_at,
   'posted_at',item.posted_at,'last_confirmed_at',item.last_confirmed_at,'expires_at',item.expires_at);
end
$$;

update private.listings
set expires_at = greatest(expires_at, coalesce(posted_at, last_confirmed_at, now()) + interval '30 days')
where state = 'published' and not is_demo and expires_at > now();
