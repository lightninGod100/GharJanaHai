create extension if not exists pg_trgm with schema extensions;

-- The FlatMate Pune search page shares a prefix with listing URLs.
create or replace function private.usable_post_url(p_url text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_url~*'(?x)^https://(
   (www\.)?facebook\.com/(groups/[a-z0-9._-]+/|[a-z0-9._-]+/)?(posts|permalink)/[0-9]+
   | (www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?
   | t\.me/(?![sc]/)[a-z0-9_]+/[0-9]+
   | (www\.)?flatmate\.in/(?!flats-for-rent-in-pune/?$)(
       (flat|flatmate|room|pg|listing|detail|property)[^[:space:]?#]* | [^[:space:]?#]+/[0-9]+
     )
   | (www\.)?nobroker\.in/property/[^[:space:]?#]+/detail
   | (www\.)?magicbricks\.com/propertyDetails/[^[:space:]?#]+
   | (www\.)?zolostays\.com/[^[:space:]?#]{4,}
   | (www\.)?stanzaliving\.com/[^[:space:]?#]{4,}
 )/?$',false)
$$;

create or replace function private.validate_share_preview(p_preview jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 p extensions.geometry;
 bhk numeric;
 pg_sharing numeric;
 available_on text;
begin
 if jsonb_typeof(p_preview) is distinct from 'object' or length(p_preview::text)>30000
  or (p_preview-array['title','locality_id','category','rent_basis','point','precision','charges',
    'property_id','source_url','posted_on','broker_hint','society','bhk','pg_sharing','gender','furnishing',
    'available_on','diet','no_smoking','no_alcohol','attached_washroom','vibe'])<>'{}'::jsonb
  or length(coalesce(btrim(p_preview->>'title'),'')) not between 1 and 180
  or coalesce(p_preview->>'category','') not in ('room','flat','pg')
  or (p_preview->>'rent_basis' is not null and p_preview->>'rent_basis' not in ('room','flat','bed'))
  or coalesce(p_preview->>'precision','approx_area') not in ('approx_area','exact_society')
  or length(coalesce(p_preview->>'source_url',''))>512
  or length(coalesce(p_preview->>'society',''))>180
 then raise exception using errcode='22023',message='Invalid public field preview'; end if;
 bhk:=case when jsonb_typeof(p_preview->'bhk')='number' then (p_preview->>'bhk')::numeric end;
 pg_sharing:=case when jsonb_typeof(p_preview->'pg_sharing')='number' then (p_preview->>'pg_sharing')::numeric end;
 available_on:=p_preview->>'available_on';
 if (p_preview->>'bhk' is not null and (bhk is null or bhk<>trunc(bhk) or bhk not between 0 and 10))
  or (p_preview->>'pg_sharing' is not null and (pg_sharing is null or pg_sharing<>trunc(pg_sharing) or pg_sharing not between 1 and 10))
  or p_preview->>'gender' not in ('male','female','any')
  or p_preview->>'furnishing' not in ('unfurnished','semi_furnished','furnished')
  or p_preview->>'diet' not in ('veg_only','veg_preferred','no_restriction')
  or p_preview->>'vibe' not in ('peaceful','balanced','social')
  or (p_preview->>'no_smoking' is not null and jsonb_typeof(p_preview->'no_smoking')<>'boolean')
  or (p_preview->>'no_alcohol' is not null and jsonb_typeof(p_preview->'no_alcohol')<>'boolean')
  or (p_preview->>'attached_washroom' is not null and jsonb_typeof(p_preview->'attached_washroom')<>'boolean')
 then raise exception using errcode='22023',message='Invalid structured preview field'; end if;
 if available_on is not null then
   if jsonb_typeof(p_preview->'available_on')<>'string' or available_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   then raise exception using errcode='22023',message='Invalid availability date'; end if;
   begin
     perform available_on::date;
   exception when datetime_field_overflow or invalid_datetime_format then
     raise exception using errcode='22023',message='Invalid availability date';
   end;
 end if;
 if not exists(select 1 from private.localities l join private.cities c on c.id=l.city_id
   where l.id=(p_preview->>'locality_id')::uuid and c.slug='pune' and c.public_enabled)
 then raise exception using errcode='22023',message='Choose a Pune locality'; end if;
 p:=private.hunt_point(p_preview->'point');
 if p is null or extensions.st_x(p) not between 73.59 and 74.16 or extensions.st_y(p) not between 18.35 and 18.76
 then raise exception using errcode='22023',message='Confirm a Pune point before requesting publication'; end if;
 if p_preview->>'property_id' is not null and (p_preview->>'category'<>'pg' or not exists(
   select 1 from private.properties where id=(p_preview->>'property_id')::uuid and is_public and category='pg'
   and locality_id=(p_preview->>'locality_id')::uuid
 )) then raise exception using errcode='22023',message='PG place does not match the reviewed vacancy'; end if;
 perform private.hunt_charges(coalesce(p_preview->'charges','[]'));
 return p_preview;
end
$$;

create or replace function public.review_share(p_request uuid,p_action text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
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
 if not private.is_curator(actor) then raise exception using errcode='42501',message='Curator access required'; end if;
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

alter table private.ai_settings
  add column if not exists ingest_llm_limit integer not null default 300 check (ingest_llm_limit > 0),
  add column if not exists ingest_geocode_limit integer not null default 1000 check (ingest_geocode_limit > 0);

create table private.ingest_sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('tg_channel','reddit_api','portal_search','chrome_push','wa_export')),
  handle text not null,
  label text not null,
  config jsonb not null default '{}',
  enabled boolean not null default false,
  consent_note text,
  cursor jsonb,
  cadence_minutes integer not null default 0,
  expected_daily integer not null default 0,
  last_run_at timestamptz,
  last_success_at timestamptz,
  consecutive_failures integer not null default 0,
  paused_reason text,
  unique (kind, handle)
);

create table private.ingest_runs (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references private.ingest_sources on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  lease_until timestamptz,
  status text not null default 'running' check (status in ('running','ok','partial','failed','blocked')),
  http_status integer,
  fetched integer not null default 0,
  new_items integer not null default 0,
  dup_items integer not null default 0,
  skipped_items integer not null default 0,
  llm_calls integer not null default 0,
  llm_tokens integer not null default 0,
  geocode_calls integer not null default 0,
  error text
);
create unique index ingest_one_running on private.ingest_runs (source_id) where status = 'running';

create table private.ingest_clusters (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references private.listings on delete set null,
  locality_id uuid references private.localities,
  category private.catalog_category,
  rent_inr integer,
  bhk smallint,
  primary_phone_hash text,
  first_posted_at timestamptz,
  last_posted_at timestamptz
);

create table private.geocoded_societies (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references private.cities,
  locality_id uuid references private.localities,
  name text not null,
  norm_name text not null,
  point extensions.geometry(Point, 4326),
  provider text not null check (provider in ('osm','geoapify','curator')),
  confidence numeric(3,2),
  miss boolean not null default false,
  checked_at timestamptz not null default now(),
  unique nulls not distinct (city_id, norm_name, locality_id)
);
create index geocoded_societies_norm_name_trgm on private.geocoded_societies using gin (norm_name extensions.gin_trgm_ops);

create table private.ingest_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references private.ingest_sources on delete cascade,
  run_id uuid references private.ingest_runs on delete set null,
  external_id text not null,
  canonical_url text check (canonical_url is null or private.usable_post_url(canonical_url)),
  posted_at timestamptz,
  seen_at timestamptz not null default now(),
  raw_text text check (length(raw_text) <= 12000),
  norm_text text,
  text_hash text,
  phone_hashes text[] not null default '{}',
  author_hash text,
  stage text not null default 'fetched'
    check (stage in ('fetched','duplicate','skipped_prefilter','extracted','rejected_intent','queued','published','failed','withdrawn')),
  extraction jsonb,
  usage jsonb,
  locality_id uuid references private.localities,
  society_id uuid references private.geocoded_societies on delete set null,
  point extensions.geometry(Point, 4326),
  precision private.pin_precision,
  cluster_id uuid references private.ingest_clusters on delete set null,
  flags text[] not null default '{}',
  would_auto_publish boolean not null default false,
  share_request_id uuid references private.share_requests on delete set null,
  source_checked_at timestamptz,
  source_gone_at timestamptz,
  purge_after timestamptz default now() + interval '30 days',
  unique (source_id, external_id)
);
create index ingest_items_phone_hashes on private.ingest_items using gin (phone_hashes);
create index ingest_items_norm_text_trgm on private.ingest_items using gin (norm_text extensions.gin_trgm_ops);
create index ingest_items_text_hash on private.ingest_items (text_hash);
create index ingest_items_canonical_url on private.ingest_items (canonical_url) where canonical_url is not null;
create index ingest_items_stage_seen_at on private.ingest_items (stage, seen_at);

alter table private.share_requests
  add column if not exists ingest_item_id uuid unique references private.ingest_items on delete set null;

create role gjh_ingest_writer nologin;
grant gjh_ingest_writer to postgres;
grant usage on schema private, extensions to gjh_ingest_writer;
grant execute on function private.usable_post_url(text) to gjh_ingest_writer;

alter table private.ingest_sources enable row level security;
alter table private.ingest_runs enable row level security;
alter table private.ingest_clusters enable row level security;
alter table private.geocoded_societies enable row level security;
alter table private.ingest_items enable row level security;

revoke all on table private.ingest_sources, private.ingest_runs, private.ingest_clusters,
  private.geocoded_societies, private.ingest_items from public, anon, authenticated, service_role;
grant select, insert, update, delete on table private.ingest_sources, private.ingest_runs,
  private.ingest_clusters, private.geocoded_societies, private.ingest_items to gjh_ingest_writer;

create policy ingest_writer on private.ingest_sources for all to gjh_ingest_writer using (true) with check (true);
create policy ingest_writer on private.ingest_runs for all to gjh_ingest_writer using (true) with check (true);
create policy ingest_writer on private.ingest_clusters for all to gjh_ingest_writer using (true) with check (true);
create policy ingest_writer on private.geocoded_societies for all to gjh_ingest_writer using (true) with check (true);
create policy ingest_writer on private.ingest_items for all to gjh_ingest_writer using (true) with check (true);

insert into private.ingest_sources (kind, handle, label, config, enabled, consent_note, cadence_minutes, expected_daily)
values
  ('tg_channel', 'pune_loksevak', 'Pune City Rooms/Flat/PG (Telegram)',
   '{"url":"https://t.me/s/pune_loksevak","access":"Public Telegram channel post"}', true, 'Public Telegram web preview', 30, 15),
  ('tg_channel', 'pune_flats_pg_Room', 'Pune Room (Telegram)',
   '{"url":"https://t.me/s/pune_flats_pg_Room","access":"Public Telegram channel post"}', true, 'Public Telegram web preview', 30, 20),
  ('portal_search', 'flatmate_pune', 'FlatMate.in Pune',
   '{"url":"https://www.flatmate.in/flats-for-rent-in-pune","access":"Login required on FlatMate.in"}',
   true, 'Slow 6-hourly single-GET structured SSR page; auto-pauses on 403/429/challenge', 360, 10),
  ('portal_search', 'nobroker_pune', 'NoBroker Pune',
   '{"url":"https://www.nobroker.in/flats-for-rent-in-pune_pune","access":"Login required on NoBroker"}',
   true, 'Slow 6-hourly single-GET ItemList JSON-LD; auto-pauses on 403/429/challenge', 360, 10),
  ('reddit_api', 'PuneFlat_Flatmates', 'r/PuneFlat_Flatmates',
   '{"subreddit":"PuneFlat_Flatmates","access":"Public Reddit post"}', false, 'Pending official Reddit OAuth Data API approval', 30, 10),
  ('reddit_api', 'PuneClassifieds', 'r/PuneClassifieds',
   '{"subreddit":"PuneClassifieds","access":"Public Reddit post"}', false, 'Pending official Reddit OAuth Data API approval', 60, 5),
  ('chrome_push', 'manual_curator_ext', 'Curator Chrome Extension',
   '{}', true, 'Human-initiated 1-click capture from FB/Telegram/Reddit/Portals', 0, 0),
  ('wa_export', 'manual_wa_export', 'WhatsApp Chat Export',
   '{}', true, 'Human-initiated local chat export with HMAC phone hashing', 0, 0)
on conflict (kind, handle) do nothing;
