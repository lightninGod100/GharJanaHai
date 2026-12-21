-- Preserve capture metadata across inbox retries and store when the source was seen.
alter table private.chrome_push_inbox
  add column seen_at timestamptz,
  add column sort text,
  add column date_source text;

create or replace function public.enqueue_chrome_push_batch(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inserted int;
begin
  insert into private.chrome_push_inbox (source_handle, platform, external_id, canonical_url, posted_at, raw_text, photos, seen_at, sort, date_source)
  select item.source_handle, item.platform, item.external_id, item.canonical_url, item.posted_at,
    item.raw_text, coalesce(item.photos, '[]'::jsonb), item.seen_at, item.sort, item.date_source
  from jsonb_to_recordset(p_items) as item(
    source_handle text, platform text, external_id text, canonical_url text,
    posted_at timestamptz, raw_text text, photos jsonb, seen_at timestamptz, sort text, date_source text
  )
  order by item.source_handle, item.external_id
  on conflict (source_handle, external_id) do nothing;
  get diagnostics inserted = row_count;
  return jsonb_build_object('enqueued', inserted, 'duplicate', jsonb_array_length(p_items) - inserted);
end
$$;

create or replace function public.ingest_save_item(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  source uuid := (p_item->>'source_id')::uuid;
  run uuid := (p_item->>'run_id')::uuid;
  external_key text := p_item->>'external_id';
  url text := p_item->>'canonical_url';
  content_hash text := p_item->>'text_hash';
  item_stage text := coalesce(p_item->>'stage', 'fetched');
  locality uuid := (p_item->>'locality_id')::uuid;
  item_category private.catalog_category := (p_item->>'category')::private.catalog_category;
  rent integer := (p_item->>'rent_inr')::integer;
  posted timestamptz := coalesce((p_item->>'posted_at')::timestamptz, now());
  phones text[] := array(select jsonb_array_elements_text(coalesce(nullif(p_item->'phone_hashes', 'null'), '[]')));
  flags text[] := array(select jsonb_array_elements_text(coalesce(nullif(p_item->'flags', 'null'), '[]')));
  cluster uuid;
  curator uuid;
  preview jsonb := nullif(p_item->'preview', 'null');
  share_id uuid;
begin
  if run is not null then
    perform 1 from private.ingest_runs r where r.id = run and r.source_id = source
      and r.status = 'running' and r.lease_until > clock_timestamp() for share;
    if not found then raise exception using errcode = 'PT409', message = 'Ingest run lease no longer active'; end if;
  end if;

  -- Serialize exact duplicates across overlapping runs and curator publication.
  if url is not null then perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(url, '/')), 93412)); end if;
  if content_hash is not null then perform pg_advisory_xact_lock(hashtextextended(content_hash, 93413)); end if;
  if item_stage <> 'duplicate' and (public.ingest_check_item(source, external_key, url, content_hash,
    p_item->>'norm_text', phones)->>'duplicate')::boolean then
    item_stage := 'duplicate';
  end if;

  if item_stage = 'queued' then
    select user_id into curator from private.curator_roles order by user_id limit 1;
    if preview is not null and curator is not null then
      begin
        preview := private.validate_share_preview(preview);
      exception when invalid_parameter_value or invalid_text_representation then
        preview := null;
      end;
    end if;
    if preview is null or curator is null then
      item_stage := 'extracted';
      flags := array_append(flags, case when curator is null then 'no_curator' else 'invalid_preview' end);
    end if;
  end if;

  insert into private.ingest_items (
    source_id, run_id, external_id, canonical_url, posted_at, seen_at, raw_text, norm_text, text_hash, phone_hashes,
    stage, extraction, usage, locality_id, society_id, point, precision, flags, would_auto_publish
  ) values (
    source, run, external_key, url, (p_item->>'posted_at')::timestamptz,
    coalesce((p_item->>'seen_at')::timestamptz, now()), p_item->>'raw_text', p_item->>'norm_text',
    content_hash, phones, item_stage, nullif(p_item->'extraction', 'null'), nullif(p_item->'usage', 'null'),
    locality, (p_item->>'society_id')::uuid, private.hunt_point(p_item->'point'),
    (p_item->>'precision')::private.pin_precision, flags,
    item_stage = 'queued' and coalesce((p_item->>'would_auto_publish')::boolean, false)
  ) on conflict (source_id, external_id) do nothing returning * into item;

  if not found then
    select * into strict item from private.ingest_items i where i.source_id = source and i.external_id = external_key;
  else
    if item_stage in ('extracted', 'queued') and phones[1] is not null and locality is not null
      and item_category is not null and rent is not null then
      perform pg_advisory_xact_lock(hashtextextended(phones[1] || ':' || locality || ':' || item_category::text, 93414));
      select c.id into cluster from private.ingest_clusters c
        where c.primary_phone_hash = phones[1] and c.locality_id = locality and c.category = item_category
          and c.last_posted_at >= now() - interval '21 days'
          and rent::numeric between c.rent_inr::numeric * 0.95 and c.rent_inr::numeric * 1.05
        order by abs(c.rent_inr::numeric - rent), c.last_posted_at desc, c.id limit 1;
      if found then
        update private.ingest_clusters set first_posted_at = least(first_posted_at, posted),
          last_posted_at = greatest(last_posted_at, posted) where id = cluster;
      else
        insert into private.ingest_clusters (locality_id, category, rent_inr, bhk, primary_phone_hash, first_posted_at, last_posted_at)
        values (locality, item_category, rent, (p_item->>'bhk')::smallint, phones[1], posted, posted) returning id into cluster;
      end if;
    end if;

    if item_stage = 'queued' then
      insert into private.share_requests (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags)
      values (curator, gen_random_uuid(), 'pending', 'paste', item.id, preview, flags) returning id into share_id;
    end if;

    if cluster is not null or share_id is not null then
      update private.ingest_items set cluster_id = cluster, share_request_id = share_id where id = item.id returning * into item;
    end if;
  end if;

  return jsonb_build_object('id', item.id, 'stage', item.stage, 'share_request_id', item.share_request_id, 'cluster_id', item.cluster_id);
end
$$;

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

create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or not (item.flags <@ array['broker','date_estimated'])
    or item.share_request_id is null
    or (p_rechecked_date is null and not item.would_auto_publish)
    or (item.posted_at is null and (p_rechecked_date is not null
      or not ('date_estimated' = any(item.flags)) or item.seen_at is null
      or item.seen_at > now() or item.seen_at < now() - interval '7 days'))
    or (item.posted_at is not null and (item.posted_at > now() or item.posted_at < now() - interval '29 days'))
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
    and request.ingest_item_id=item.id and request.state='pending' and request.flags <@ array['broker','date_estimated']
    and request.preview->>'source_url'=item.canonical_url
    and (p_rechecked_date is not null or item.posted_at is null or request.created_at >= now() - interval '15 minutes')
    and (request.preview->>'posted_on')::date is not distinct from private.kolkata_day(item.posted_at)
    and exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000)
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true,
      'confirmed_on',case when item.posted_at is null then private.kolkata_day(item.seen_at) end),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;
