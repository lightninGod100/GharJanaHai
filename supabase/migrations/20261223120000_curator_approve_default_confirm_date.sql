-- A curator's approval confirms availability when the source date is missing or too old.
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

 if p_action='dismiss' and item.state in ('pending','needs_changes') then
   update private.share_requests set state='dismissed',reviewed_at=now(),reviewed_by=actor where id=p_request;
   return jsonb_build_object('id',p_request,'state','dismissed');
 end if;
 if p_action='needs_changes' and item.state in ('pending','needs_changes') then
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
 -- Approving without a recent post date supplies a confirmation unless one was provided.
 if confirm_date is null and (post_date is null or post_date<today-29) then
   confirm_date:=today;
 end if;
 if post_date>today or confirm_date>today
   or (post_date is null and confirm_date<today-7)
   or greatest(post_date,confirm_date)<today-29 then
   raise exception using errcode='22023',message='Supply a recent, dated availability confirmation';
 end if;
 if post_date is null then
   post_time:=null;
   expiry:=(confirm_date::timestamp at time zone 'Asia/Kolkata')+interval '23 days';
 else
   -- Ingest keeps an exact timestamp when available. Manual reviews supply Kolkata dates.
   select i.posted_at into post_time from private.ingest_items i
     where i.id=item.ingest_item_id and private.kolkata_day(i.posted_at)=post_date;
   post_time:=coalesce(post_time,post_date::timestamp at time zone 'Asia/Kolkata');
   expiry:=greatest(post_time,confirm_date::timestamp at time zone 'Asia/Kolkata')+interval '30 days';
 end if;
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
