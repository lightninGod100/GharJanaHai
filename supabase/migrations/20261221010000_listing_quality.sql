create function private.review_share_implementation(p_request uuid,p_action text,p_evidence jsonb,actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 item private.share_requests;
 source_kind text;
 post_date date;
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
   or greatest(post_date,confirm_date)<today-13 then
   raise exception using errcode='22023',message='Supply a recent, dated availability confirmation';
 end if;
 expiry:=((greatest(post_date,confirm_date)+14)::timestamp at time zone 'Asia/Kolkata');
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
   post_date::timestamp at time zone 'Asia/Kolkata',confirm_date::timestamp at time zone 'Asia/Kolkata',expiry,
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

revoke all on function private.review_share_implementation(uuid,text,jsonb,uuid) from public, anon, authenticated, service_role;

create or replace function public.review_share(p_request uuid,p_action text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := private.hunt_actor();
begin
  if not private.is_curator(actor) then raise exception using errcode='42501', message='Curator access required'; end if;
  return private.review_share_implementation(p_request,p_action,p_evidence,actor);
end
$$;

create function public.ingest_auto_publish(p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or not item.would_auto_publish or cardinality(item.flags) <> 0
    or item.share_request_id is null or item.posted_at is null or item.posted_at > now()
    or item.posted_at < now() - interval '13 days' or item.seen_at < now() - interval '15 minutes'
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.enabled and source.paused_reason is null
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

revoke all on function public.ingest_auto_publish(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ingest_auto_publish(uuid) to service_role;

create table private.live_listing_checks (
  listing_id uuid primary key references private.listings on delete cascade,
  lease uuid,
  lease_until timestamptz,
  next_check_at timestamptz not null default '-infinity',
  checked_at timestamptz,
  source_url text,
  reason text check (reason in ('sale_candidate','removed_candidate','different_destination','nsfw_candidate','suspicious_content','unusual_rent','duplicate_source')),
  destination text,
  retry_count integer not null default 0,
  revision uuid not null default gen_random_uuid(),
  kept_at timestamptz
);

alter table private.live_listing_checks enable row level security;
revoke all on private.live_listing_checks from public, anon, authenticated, service_role;

create function public.claim_live_listing_checks(p_limit integer default 12)
returns jsonb language sql security definer set search_path = '' as $$
  with due as (
    select l.id
    from private.listings l
    left join private.live_listing_checks check_row on check_row.listing_id=l.id
    where l.state='published' and l.expires_at>now() and not l.is_demo and not l.is_test
      and coalesce(check_row.next_check_at,'-infinity')<=now()
      and coalesce(check_row.lease_until,'-infinity')<=now()
    order by check_row.next_check_at nulls first,l.id
    limit least(greatest(coalesce(p_limit,12),1),16)
    for update of l skip locked
  ), leased as (
    insert into private.live_listing_checks as check_row (listing_id,lease,lease_until)
    select id,gen_random_uuid(),now()+interval '4 minutes' from due
    on conflict (listing_id) do update set lease=excluded.lease,lease_until=excluded.lease_until
      where coalesce(check_row.lease_until,'-infinity')<=now()
    returning listing_id,lease
  ), property as (
    select l.id, leased.lease, l.title, contact.source_url, submitted.raw_text, submitted.flags, submitted.posted_at,
      (select coalesce(jsonb_agg(p.thumbnail_key order by p.position,p.id),'[]'::jsonb) from private.room_photos p
        where p.listing_id=l.id and p.state='attached' and p.thumbnail_key is not null) as photos,
      (select min(c.amount_inr) from private.listing_charges c
        where c.listing_id=l.id and c.type='rent' and c.due='monthly' and c.state='amount') as monthly_rent,
      exists (select 1 from private.contact_paths other join private.listings duplicate on duplicate.id=other.listing_id
        where other.listing_id<>l.id and lower(rtrim(other.source_url,'/'))=lower(rtrim(contact.source_url,'/'))
          and other.revoked_at is null and duplicate.state='published' and duplicate.expires_at>now()
          and not duplicate.is_demo and not duplicate.is_test) as duplicate_source
    from leased join private.listings l on l.id=leased.listing_id
    left join lateral (select cp.source_url from private.contact_paths cp where cp.listing_id=l.id and cp.kind='source_url'
      and cp.revoked_at is null and cp.verified_at is not null order by cp.verified_at desc,cp.id limit 1) contact on true
    left join lateral (select item.raw_text,item.flags,item.posted_at from private.share_requests request
      join private.ingest_items item on item.id=request.ingest_item_id
      where request.listing_id=l.id order by request.created_at desc limit 1) submitted on true
  )
  select coalesce(jsonb_agg(to_jsonb(property)),'[]'::jsonb) from property;
$$;

create function public.finish_live_listing_check(p_listing uuid,p_lease uuid,p_reason text,p_destination text,p_retry boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_source text;
begin
  if p_destination is not null and (length(p_destination)>600 or p_destination !~*
    '^https://(www\.)?(magicbricks\.com|nobroker\.in|flatmate\.in|nextflat\.in|reddit\.com|t\.me|facebook\.com|zolostays\.com|stanzaliving\.com|whatsapp\.com)/[^[:space:]\\]*$')
  then p_destination := null; end if;
  select cp.source_url into current_source from private.contact_paths cp where cp.listing_id=p_listing and cp.kind='source_url'
    and cp.revoked_at is null and cp.verified_at is not null order by cp.verified_at desc,cp.id limit 1;

  update private.live_listing_checks current_check set
    lease=null, lease_until=null, checked_at=now(),
    next_check_at=case when p_retry and retry_count<1 then now()+interval '45 minutes'
      else ((date_trunc('day',now() at time zone 'Asia/Kolkata')+interval '1 day 10 hours 30 minutes') at time zone 'Asia/Kolkata') end,
    retry_count=case when p_retry and retry_count<1 then retry_count+1 else 0 end,
    source_url=current_source,
    reason=case when p_retry and p_reason is null then current_check.reason else p_reason end,
    destination=case when p_retry and p_reason is null then current_check.destination else p_destination end,
    revision=case when (not p_retry or p_reason is not null) and
      (current_check.reason,current_check.destination,current_check.source_url) is distinct from (p_reason,p_destination,current_source)
      then gen_random_uuid() else current_check.revision end,
    kept_at=case when (not p_retry or p_reason is not null) and
      (current_check.reason,current_check.destination,current_check.source_url) is distinct from (p_reason,p_destination,current_source)
      then null else current_check.kept_at end
  where listing_id=p_listing and lease=p_lease and lease_until>now();
  return found;
end
$$;

revoke all on function public.claim_live_listing_checks(integer), public.finish_live_listing_check(uuid,uuid,text,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_live_listing_checks(integer), public.finish_live_listing_check(uuid,uuid,text,text,boolean) to service_role;

create or replace function public.dev_listing_review_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode='42501',message='Dev access required'; end if;
  with findings as (
    select listing_id,source_url,final_url,checked_at,reason,revision from private.listing_reviews
      where reason<>'rental_detail_seen' and kept_at is null
    union all
    select listing_id,source_url,destination,checked_at,reason,revision from private.live_listing_checks
      where reason is not null and kept_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('listing_id',f.listing_id,'title',l.title,'reason',f.reason,
    'source_url',f.source_url,'final_url',f.final_url,'checked_at',f.checked_at,'revision',f.revision)
    order by f.checked_at desc,f.listing_id),'[]'::jsonb) into result
  from findings f join private.listings l on l.id=f.listing_id
  where l.state='published' and l.expires_at>now() and not l.is_demo
    and (f.source_url is null or exists (select 1 from private.contact_paths cp where cp.listing_id=l.id
      and cp.kind='source_url' and cp.source_url=f.source_url and cp.revoked_at is null and cp.verified_at is not null));
  return result;
end
$$;

create or replace function public.dev_keep_listing_review(p_listing_id uuid,p_revision uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then raise exception using errcode='42501',message='Dev access required'; end if;
  update private.listing_reviews set kept_at=now(),kept_by=auth.uid()
  where listing_id=p_listing_id and revision=p_revision and kept_at is null and reason<>'rental_detail_seen';
  if found then return true; end if;
  update private.live_listing_checks set kept_at=now()
  where listing_id=p_listing_id and revision=p_revision and kept_at is null and reason is not null;
  return found;
end
$$;

create function public.curator_incomplete_ingest()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_curator(private.hunt_actor()) then raise exception using errcode='42501',message='Curator access required'; end if;
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.seen_at desc),'[]'::jsonb) into result from (
    select i.id,s.label as source,i.canonical_url,i.flags,i.seen_at,left(i.raw_text,500) as excerpt
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    where i.stage in ('extracted','failed') and i.share_request_id is null and i.purge_after>now()
    order by i.seen_at desc,i.id limit 100
  ) recent;
  return result;
end
$$;

revoke all on function public.curator_incomplete_ingest() from public,anon,authenticated,service_role;
grant execute on function public.curator_incomplete_ingest() to authenticated;

