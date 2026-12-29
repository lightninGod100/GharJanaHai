-- Keep write-heavy summaries off listings. The existing GiST point and
-- partial property indexes serve the viewport and directory anti-join.
create index if not exists contact_paths_catalog_method_idx
  on private.contact_paths(contact_method_id, listing_id) where contact_method_id is not null;
create index if not exists contact_paths_catalog_listing_idx
  on private.contact_paths(listing_id) where revoked_at is null;

create table if not exists private.listing_catalog_facts (
  listing_id uuid primary key references private.listings(id) on delete cascade,
  primary_contact_kind private.contact_kind,
  primary_source_url text,
  contact_verified_at timestamptz,
  has_live_contact boolean not null,
  has_contact_details boolean not null,
  has_attached_photo boolean not null,
  has_approved_photo boolean not null,
  approved_thumbnail_key text,
  photo_rank_bonus integer not null,
  has_deposit_or_multi_charge boolean not null,
  rent_inr integer,
  monthly numeric,
  charges jsonb not null,
  cost_complete boolean not null,
  pin jsonb not null,
  point extensions.geometry(Point,4326) not null,
  signing numeric
) with (fillfactor=85);
alter table private.listing_catalog_facts enable row level security;
revoke all on private.listing_catalog_facts from public, anon, authenticated, service_role;

-- The same projection supplies backfill and single-listing refreshes. Keep
-- the best non-revoked path including scheduled verifications. Before its
-- timestamp the read path resolves the current winner from the original view.
create or replace view private.catalog_fact_source as
select l.id as listing_id, cp.kind as primary_contact_kind, cp.source_url as primary_source_url,
  cp.verified_at as contact_verified_at, cp.kind is not null as has_live_contact,
  exists (select 1 from private.contact_paths p where p.listing_id=l.id and p.revoked_at is null
    and (p.poster_contact is not null or p.contact_method_id is not null)) as has_contact_details,
  photos.has_attached_photo, photos.has_approved_photo, photos.approved_thumbnail_key,
  photos.photo_rank_bonus, costs.has_deposit_or_multi_charge, price.rent_inr,
  case when price.rent_inr is not null then greatest(price.rent_inr,costs.monthly) end as monthly,
  costs.charges,price.rent_inr is not null and l.rent_basis is not null and costs.complete as cost_complete,
  jsonb_build_object('kind','vacancy','id',l.id,'title',l.title,'category',l.category,
    'point',jsonb_build_array(extensions.st_x(l.point),extensions.st_y(l.point)),
    'precision',l.precision,'rent_inr',price.rent_inr,'rent_basis',l.rent_basis) as pin,
  l.point,
  case when costs.signing > 0 or costs.signing_complete then costs.signing end as signing
from private.listings l
left join lateral (
  select p.kind,p.source_url,p.verified_at
  from private.contact_paths p left join private.contact_methods m on m.id=p.contact_method_id
  where p.listing_id=l.id and p.verified_at is not null and p.revoked_at is null
    and (p.kind <> 'tenant_request' or (m.owner_id=l.owner_id and m.revoked_at is null))
    and (p.kind <> 'poster_permission' or l.is_demo or private.permission_path_verified(p.id))
  order by (p.kind='tenant_request') desc,p.verified_at desc,p.id limit 1
) cp on true
left join private.listing_charges r on r.listing_id=l.id and r.type='rent'
cross join lateral (
  select case r.state when 'zero' then 0 when 'amount' then r.amount_inr end as rent_inr,
    case when r.state in ('included','zero') then 0 when r.state='amount' then r.amount_inr end as amount
) price
cross join lateral (
  select count(*)>0 as has_attached_photo,
    count(*) filter (where moderation_status='approved' and thumbnail_key<>'')>0 as has_approved_photo,
    (array_agg(thumbnail_key order by position) filter (where moderation_status='approved'))[1] as approved_thumbnail_key,
    coalesce(max(case
      when source_origin in ('tenant','telegram','reddit','facebook','wa_channel') then 60
      when source_origin in ('nobroker','magicbricks','flatmate') then 20
      else 0 end) filter (where moderation_status='approved' and quality_score>=3),0)
      / case when price.rent_inr is null then 4 else 1 end as photo_rank_bonus
  from private.room_photos where listing_id=l.id and state='attached'
) photos
cross join lateral (
  select count(*) filter (where c.type='deposit' and c.amount_inr is not null)>0
      or count(c.amount_inr)>=2 as has_deposit_or_multi_charge,
    coalesce(jsonb_agg(jsonb_build_object(
      'type',c.type,'amount_inr',c.amount_inr,'state',c.state,'due',c.due,
      'multiplier_months',c.multiplier_months,'multiplier_basis',c.multiplier_basis,
      'first_payment_at_signing',c.first_payment_at_signing
    ) order by c.type,c.due,c.id),'[]') as charges,
    count(distinct c.type)=5 and coalesce(bool_and(coalesce(
      c.state in ('included','zero') or c.amount_inr=0 or c.due='later'
      or ((c.amount_inr is not null or (c.multiplier_months is not null and c.multiplier_basis=l.rent_basis))
        and (c.due='signing' or (c.due='monthly' and c.first_payment_at_signing is not null)))
    ,false)),false) as complete,
    sum(a.amount) filter (where c.due='monthly') as monthly,
    coalesce(sum(a.amount) filter (where a.at_signing),0) as signing,
    price.amount is not null and l.rent_basis is not null
      and count(distinct c.type) filter (where c.type<>'rent')=4
      and not bool_or((c.due is null and a.amount is distinct from 0)
        or (c.due='monthly' and c.first_payment_at_signing is null and a.amount is distinct from 0)
        or (a.at_signing and a.amount is null)) as signing_complete
  from private.listing_charges c
  cross join lateral (
    select case when c.state in ('included','zero') then 0
      when c.state='amount' then coalesce(c.amount_inr,
        case when c.multiplier_basis=l.rent_basis then round(price.amount*c.multiplier_months) end)
      end as amount,
      (c.due='signing' or (c.due='monthly' and c.first_payment_at_signing is true)) as at_signing
  ) a
  where c.listing_id=l.id
) costs;
revoke all on private.catalog_fact_source from public, anon, authenticated, service_role;

create or replace function private.refresh_catalog_facts(ids uuid[])
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Serialize competing child edits before taking a fresh READ COMMITTED
  -- snapshot. NO KEY UPDATE permits foreign-key checks by concurrent writers.
  if ids is not null then
    perform 1 from private.listings where id=any(ids) order by id for no key update;
  end if;
  insert into private.listing_catalog_facts as old_fact
  select * from private.catalog_fact_source where ids is null or listing_id=any(ids)
  on conflict (listing_id) do update set
    (primary_contact_kind,primary_source_url,contact_verified_at,has_live_contact,
     has_contact_details,has_attached_photo,has_approved_photo,approved_thumbnail_key,photo_rank_bonus,
     has_deposit_or_multi_charge,rent_inr,monthly,charges,cost_complete,pin,point,signing) =
    (excluded.primary_contact_kind,excluded.primary_source_url,excluded.contact_verified_at,
     excluded.has_live_contact,excluded.has_contact_details,excluded.has_attached_photo,excluded.has_approved_photo,
     excluded.approved_thumbnail_key,excluded.photo_rank_bonus,excluded.has_deposit_or_multi_charge,
     excluded.rent_inr,excluded.monthly,excluded.charges,excluded.cost_complete,excluded.pin,excluded.point,excluded.signing)
  where old_fact is distinct from excluded;
end $$;
alter function private.refresh_catalog_facts(uuid[]) owner to postgres;
revoke all on function private.refresh_catalog_facts(uuid[]) from public, anon, authenticated, service_role;

create or replace function private.sync_catalog_facts()
returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[];
begin
  if tg_op='TRUNCATE' then
    perform private.refresh_catalog_facts(null);
    return null;
  end if;
  if tg_table_name='listings' then
    ids := array[new.id];
  elsif tg_table_name='contact_methods' then
    select array_agg(distinct listing_id) into ids from private.contact_paths where contact_method_id=new.id;
  else
    if tg_table_name='contact_paths' and tg_op<>'DELETE' then
      -- A concurrent method revocation must see this path or finish before our refresh.
      perform 1 from private.contact_methods where id=new.contact_method_id for share;
    end if;
    ids := array[old.listing_id,new.listing_id];
  end if;
  if ids is not null then perform private.refresh_catalog_facts(ids); end if;
  return null;
end $$;
alter function private.sync_catalog_facts() owner to postgres;
revoke all on function private.sync_catalog_facts() from public, anon, authenticated, service_role;

create or replace trigger sync_catalog_facts after insert or update of owner_id,is_demo,rent_basis,title,category,point,precision
  on private.listings for each row execute function private.sync_catalog_facts();
create or replace trigger sync_catalog_facts after insert or update or delete
  on private.contact_paths for each row execute function private.sync_catalog_facts();
-- Method deletes cascade to contact_paths.
create or replace trigger sync_catalog_facts after update of owner_id,revoked_at
  on private.contact_methods for each row execute function private.sync_catalog_facts();
create or replace trigger sync_catalog_facts after insert or update of listing_id,state,thumbnail_key,
  moderation_status,quality_score,source_origin,position or delete
  on private.room_photos for each row execute function private.sync_catalog_facts();
create or replace trigger sync_catalog_facts after insert or update or delete
  on private.listing_charges for each row execute function private.sync_catalog_facts();

-- TRUNCATE bypasses row triggers. Contact method truncation must cascade to paths.
create or replace trigger reset_catalog_facts after truncate on private.contact_paths
  for each statement execute function private.sync_catalog_facts();
create or replace trigger reset_catalog_facts after truncate on private.room_photos
  for each statement execute function private.sync_catalog_facts();
create or replace trigger reset_catalog_facts after truncate on private.listing_charges
  for each statement execute function private.sync_catalog_facts();

select private.refresh_catalog_facts(null);
create index if not exists listing_catalog_viewport_idx
  on private.listing_catalog_facts using gist(point) where has_live_contact;
analyze private.listing_catalog_facts;

create or replace function private.scheduled_catalog_contact(target uuid)
returns private.visible_vacancies language sql stable set search_path='' as $$
  select v from private.visible_vacancies v where v.id=target
$$;
revoke all on function private.scheduled_catalog_contact(uuid) from public, anon, authenticated, service_role;

-- Keep publication, expiry, city and actor checks live. Only a future-dated
-- winner needs the old time-dependent lookup, including any older fallback.
create or replace view private.discover_vacancies as
select l.id,l.property_id,l.title,l.category,f.point,l.precision,loc.name as locality,
  f.rent_inr,l.rent_basis,l.is_demo,l.is_broker,l.bhk,l.pg_sharing,l.gender,
  l.furnishing,l.available_on,l.diet,l.no_smoking,l.no_alcohol,l.attached_washroom,l.vibe,
  coalesce(greatest(l.last_confirmed_at,l.bumped_at),l.posted_at,l.first_seen_at) as sort_at,
  case when f.contact_verified_at<=now() then f.primary_contact_kind else
    (private.scheduled_catalog_contact(l.id)).contact_kind end as contact_kind,
  case when f.contact_verified_at<=now() then f.primary_source_url else
    (private.scheduled_catalog_contact(l.id)).source_url end as source_url,
  l.posted_at,l.bumped_at,l.last_confirmed_at,l.locality_id,l.is_test or l.is_demo as is_test,
  f.photo_rank_bonus,f.has_deposit_or_multi_charge,f.has_contact_details,
  f.has_attached_photo,f.has_approved_photo,f.monthly,f.signing,f.pin,l.point as listing_point
from private.listings l
join private.listing_catalog_facts f on f.listing_id=l.id
join private.localities loc on loc.id=l.locality_id
join private.cities city on city.id=loc.city_id
where city.public_enabled and l.state='published' and l.expires_at>now()
  and f.has_live_contact and (f.contact_verified_at<=now()
    or (private.scheduled_catalog_contact(l.id)).id is not null)
  and ((not l.is_test and not l.is_demo) or (select public.is_dev_user()));
revoke all on private.discover_vacancies from public, anon, authenticated, service_role;


-- Pass only page-sized data to the JSON formatter. The single-argument
-- catalog_card remains available to callers using the original views.
create or replace function private.catalog_card(entry private.catalog_entries,
  featured_at timestamptz,complete boolean,charge_list jsonb,thumbnail text)
returns jsonb language sql stable set search_path='' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'source_url', entry.source_url,
  'homepage_featured_at',featured_at,
  'cost_complete',coalesce(complete,false),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at,
  'charges',coalesce(charge_list,'[]'::jsonb),'thumbnail_key',thumbnail
)
$$;
revoke all on function private.catalog_card(private.catalog_entries,timestamptz,boolean,jsonb,text)
  from public, anon, authenticated, service_role;

create or replace function private.catalog_platform(url text)
returns text language sql immutable set search_path='' as $$
  select case
        when host ~* '(^|\.)nobroker\.in$' then 'nobroker'
        when host ~* '(^|\.)magicbricks\.com$' then 'magicbricks'
        when host ~* '^rentmeup\.in$' then 'rentmeup'
        when host ~* '(^|\.)nextflat\.in$' then 'nextflat'
        when host ~* '(^|\.)(t\.me|telegram\.me|telegram\.org)$' then 'telegram'
        when host ~* '(^|\.)(reddit\.com|redd\.it)$' then 'reddit'
        when host ~* '(^|\.)facebook\.com$' then 'facebook'
        when host ~* '(^|\.)(whatsapp\.com|wa\.me)$' then 'channel'
        when host ~* '(^|\.)flatmate\.in$' then 'flatmate'
        else 'direct'
      end
  from (select coalesce(substring(url from '^https://([^/:?#]+)'), '') as host) src
$$;
revoke all on function private.catalog_platform(text) from public, anon, authenticated, service_role;

-- Specialize the plan to this viewport and eliminate disabled filter branches.
create or replace function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = ''
  set plan_cache_mode = force_custom_plan as $$
declare
  portal_pattern constant text := '(nobroker|magicbricks|rentmeup\.in|99acres|housing\.com|nestaway|stanzaliving|zolo)';
  social_pattern constant text := '(^|\.)(t\.me|telegram\.me|reddit\.com|facebook\.com|whatsapp\.com|wa\.me|instagram\.com|x\.com|twitter\.com|flatmate\.in)$';
  actor_is_dev boolean := public.is_dev_user();
  bounds jsonb := p_query->'extent';
  filters jsonb := coalesce(p_query->'filters', '{}'::jsonb);
  requested_category private.catalog_category;
  requested_categories private.catalog_category[];
  location_filter jsonb := filters->'locations';
  location_terms text[];
  furnishing_filter jsonb := filters->'furnishing';
  furnishing_values private.furnishing[];
  include_unknown_furnishing boolean := false;
  batch_size integer := coalesce((p_query->>'page_size')::integer, 50);
  cursor_value jsonb := nullif(p_query->'cursor', 'null'::jsonb);
  cursor_at timestamptz;
  cursor_key text;
  cursor_sort_value numeric;
  sort_mode text := coalesce(p_query->>'sort', 'recommended');
  include_pins boolean;
  monthly_budget boolean;
  scope jsonb;
  west float8;
  south float8;
  east float8;
  north float8;
  viewport extensions.geometry;
  result jsonb;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['extent', 'filters', 'category', 'categories', 'page_size', 'cursor', 'sort', 'include_pins']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
    or (p_query ? 'sort' and jsonb_typeof(p_query->'sort') is distinct from 'string')
    or sort_mode not in ('recommended','fresh','monthly_asc','monthly_desc','signing_asc','signing_desc')
    or (p_query ? 'include_pins' and jsonb_typeof(p_query->'include_pins') is distinct from 'boolean')
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','locations','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe','source_type','has_contact','platform','photo_mode','show_test','has_photos','monthly_budget']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','has_contact','show_test','has_photos','monthly_budget']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'locations' then jsonb_typeof(f.value) is distinct from 'array'
      when f.key = 'furnishing' then jsonb_typeof(f.value) not in ('string', 'array')
      when f.key = 'source_type' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('social', 'portal')
      when f.key = 'platform' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in
          ('nobroker', 'magicbricks', 'nextflat', 'rentmeup', 'telegram', 'reddit', 'facebook', 'channel', 'flatmate', 'direct')
      when f.key = 'photo_mode' then
        jsonb_typeof(f.value) <> 'string' or (f.value #>> '{}') not in ('with', 'without')
      when f.key = 'move_in_by' then (f.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(f.value) <> 'string'
      else jsonb_typeof(f.value) <> 'string'
    end
  ) or coalesce((filters->>'min_rent')::integer < 0, false)
    or coalesce((filters->>'min_rent')::integer > (filters->>'max_rent')::integer, false)
  then raise exception using errcode = '22023', message = 'Invalid catalog filter value'; end if;

  if p_query ? 'categories' then
    if jsonb_typeof(p_query->'categories') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Invalid catalog categories';
    end if;
    if jsonb_array_length(p_query->'categories') not between 1 and 3
      or exists (
        select 1 from jsonb_array_elements(p_query->'categories') as c(value)
        where jsonb_typeof(c.value) <> 'string' or c.value #>> '{}' not in ('room', 'flat', 'pg')
      )
      or (select count(distinct c.value) from jsonb_array_elements(p_query->'categories') as c(value))
        <> jsonb_array_length(p_query->'categories')
    then raise exception using errcode = '22023', message = 'Invalid catalog categories'; end if;

    select array_agg(c.value::private.catalog_category)
      into requested_categories
    from jsonb_array_elements_text(p_query->'categories') as c(value);
  else
    requested_category := (p_query->>'category')::private.catalog_category;
  end if;

  if location_filter is not null then
    if jsonb_array_length(location_filter) not between 1 and 20 or exists (
      select 1 from jsonb_array_elements(location_filter) as loc(value)
      where jsonb_typeof(loc.value) <> 'string'
        or char_length(loc.value #>> '{}') > 120
        or (loc.value #>> '{}') !~ '[^[:space:]]'
    )
    then raise exception using errcode = '22023', message = 'Invalid catalog locations'; end if;

    select array_agg(distinct normalized.term) into location_terms
    from jsonb_array_elements_text(location_filter) as loc(value)
    cross join lateral (select private.normalize_location(loc.value) as term) as normalized
    where normalized.term <> '';
  end if;

  if furnishing_filter is not null then
    if jsonb_typeof(furnishing_filter) = 'string' then
      furnishing_filter := jsonb_build_array(furnishing_filter);
    end if;
    if jsonb_array_length(furnishing_filter) = 0 or exists (
      select 1 from jsonb_array_elements(furnishing_filter) as f(value)
      where jsonb_typeof(f.value) <> 'string'
        or f.value #>> '{}' not in ('unfurnished', 'semi_furnished', 'furnished', 'unknown')
    )
    then raise exception using errcode = '22023', message = 'Invalid catalog furnishing'; end if;

    select array_agg(nullif(f.value, 'unknown')::private.furnishing)
        filter (where f.value <> 'unknown'), bool_or(f.value = 'unknown')
      into furnishing_values, include_unknown_furnishing
    from jsonb_array_elements_text(furnishing_filter) as f(value);
  end if;

  if filters ?| array['platform', 'photo_mode', 'show_test'] and not actor_is_dev then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  include_pins := coalesce((p_query->>'include_pins')::boolean, true);
  monthly_budget := coalesce((filters->>'monthly_budget')::boolean, false)
    and filters ?| array['min_rent', 'max_rent'];
  west := (bounds->>0)::float8;
  south := (bounds->>1)::float8;
  east := (bounds->>2)::float8;
  north := (bounds->>3)::float8;
  if not (west >= -180 and east <= 180 and south >= -90 and north <= 90
    and east > west and north > south and east - west <= 1 and north - south <= 1)
  then raise exception using errcode = '22023', message = 'Viewport exceeds catalog bounds'; end if;
  viewport := extensions.st_makeenvelope(west, south, east, north, 4326);
  scope := jsonb_build_object('extent', bounds, 'filters', filters, 'category', requested_category);
  if requested_categories is not null then
    scope := scope || jsonb_build_object('categories', p_query->'categories');
  end if;
  -- Keep old recommended cursors valid. Pin inclusion changes only the response projection.
  if sort_mode <> 'recommended' then scope := scope || jsonb_build_object('sort', sort_mode); end if;
  if cursor_value is not null then
    if jsonb_typeof(cursor_value) is distinct from 'object' or cursor_value->'scope' is distinct from scope
      or coalesce(cursor_value->>'key', '') !~ '^(place|vacancy):[0-9a-f-]{36}$'
      or cursor_value->>'sort_at' is null
      or (cursor_value ? 'rank_score' and (
        jsonb_typeof(cursor_value->'rank_score') <> 'number' or cursor_value->>'rank_score' !~ '^[0-9]{1,3}$'
      ))
      or (sort_mode like 'monthly_%' or sort_mode like 'signing_%') and (
        not (cursor_value ? 'sort_value')
        or jsonb_typeof(cursor_value->'sort_value') not in ('null', 'number')
      )
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
    cursor_sort_value := case sort_mode
      when 'recommended' then -coalesce((cursor_value->>'rank_score')::integer, 0)
      when 'fresh' then 0
      else coalesce((cursor_value->>'sort_value')::numeric, 'Infinity'::numeric)
    end;
  end if;

  with entries as (
    select 'vacancy'::text as kind,v.id,v.title,v.category,v.point,v.precision,v.locality,
      v.rent_inr,v.rent_basis,v.is_demo,v.is_broker,v.bhk,v.pg_sharing,v.gender,v.furnishing,
      v.available_on,v.diet,v.no_smoking,v.no_alcohol,v.attached_washroom,v.vibe,v.sort_at,
      v.contact_kind,v.source_url,v.posted_at,v.bumped_at,v.last_confirmed_at,v.locality_id,
      v.is_test,v.photo_rank_bonus,v.has_deposit_or_multi_charge,v.has_contact_details,
      v.has_attached_photo,v.has_approved_photo,v.monthly,v.signing,case when include_pins and cursor_at is null then v.pin end as pin
    from private.discover_vacancies v
    -- Bound both sides of the join before ranking.
    where v.listing_point operator(extensions.&&) viewport
    union all
    select 'place',p.id,p.title,p.category,p.point,p.precision,loc.name,
      null,null,p.is_demo,null,null,null,null,null,null,null,null,null,null,null,p.first_seen_at,
      null,null,null,null,null,p.locality_id,p.is_demo,0,false,false,false,false,null,null,
      case when include_pins and cursor_at is null then jsonb_build_object(
        'kind','place','id',p.id,'title',p.title,'category',p.category,
        'point',jsonb_build_array(extensions.st_x(p.point),extensions.st_y(p.point)),
        'precision',p.precision,'rent_inr',null,'rent_basis',null) end
    from private.properties p
    join private.localities loc on loc.id=p.locality_id
    join private.cities city on city.id=loc.city_id
    where city.public_enabled and p.category='pg' and p.is_public
      and (not p.is_demo or actor_is_dev)
      -- Dev-visible test vacancies suppress directory places even with show_test off.
      and not exists (select 1 from private.discover_vacancies v where v.property_id=p.id)
  ), filtered as (
    select entry.kind,entry.id,entry.sort_at as original_sort_at,entry.pin,
      entry.contact_kind,entry.source_url,entry.locality_id,
      coalesce(case when sort_mode='fresh' then entry.posted_at end,entry.sort_at) as sort_at,
      entry.kind || ':' || entry.id::text as key,
      entry.is_test,entry.monthly,entry.signing,
      case when sort_mode='recommended' then (
        case when entry.kind='vacancy' then 10 + entry.photo_rank_bonus else 0 end
        + case when entry.rent_inr is not null then 50 else 0 end
        + case when entry.has_deposit_or_multi_charge then 10 else 0 end
        + case when entry.bhk is not null or entry.furnishing is not null or entry.available_on is not null
          then 5 else 0 end
      ) else 0 end as rank_score
    from entries entry
    cross join lateral (
      select coalesce(substring(entry.source_url from '^https://([^/:?#]+)'), '') as source_host
    ) as source
    where entry.point operator(extensions.&&) viewport
      and (not entry.is_test or (actor_is_dev and coalesce((filters->>'show_test')::boolean, false)))
      and case when requested_categories is not null then entry.category = any(requested_categories)
        else requested_category is null or entry.category = requested_category end
      and (location_terms is null or exists (
        select 1 from unnest(location_terms) as loc(term)
        where ' ' || private.normalize_location(coalesce(entry.locality, '') || ' ' || coalesce(entry.title, ''))
          like '% ' || loc.term || '%'
      ))
      and (coalesce((filters->>'show_brokers')::boolean, true) or entry.is_broker is distinct from true)
      and (monthly_budget or not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (monthly_budget or not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
      and (not (filters ? 'bhk') or entry.bhk = (filters->>'bhk')::integer)
      and (not (filters ? 'pg_sharing') or entry.pg_sharing = (filters->>'pg_sharing')::integer)
      and (not (filters ? 'gender') or entry.gender = (filters->>'gender')::private.gender
           or entry.gender = 'any')
      and (furnishing_filter is null or entry.furnishing = any(furnishing_values)
        or (include_unknown_furnishing and entry.furnishing is null))
      and (not (filters ? 'move_in_by') or entry.available_on <= (filters->>'move_in_by')::date)
      and (not coalesce((filters->>'veg_only')::boolean, false) or entry.diet = 'veg_only')
      and (not coalesce((filters->>'no_smoking')::boolean, false) or entry.no_smoking)
      and (not coalesce((filters->>'no_alcohol')::boolean, false) or entry.no_alcohol)
      and (not coalesce((filters->>'attached_washroom')::boolean, false) or entry.attached_washroom)
      and (not (filters ? 'vibe') or entry.vibe = (filters->>'vibe')::private.vibe)
      and (not (filters ? 'platform') or private.catalog_platform(entry.source_url) = filters->>'platform')
      and (not coalesce((filters->>'has_photos')::boolean, false) or entry.has_approved_photo)
      and (not (filters ? 'photo_mode') or (filters->>'photo_mode' = 'with') = entry.has_attached_photo)
      and (not (filters ? 'source_type') or (
        entry.kind = 'vacancy' and case filters->>'source_type'
          when 'portal' then source.source_host ~* portal_pattern
          when 'social' then source.source_host !~* portal_pattern
            and (entry.contact_kind in ('tenant_request', 'poster_permission') or source.source_host ~* social_pattern)
        end
      ))
      and (not coalesce((filters->>'has_contact')::boolean, false) or (
        entry.kind = 'vacancy' and (
          entry.contact_kind in ('tenant_request', 'poster_permission')
          or entry.has_contact_details
          or exists (
            select 1 from private.ingest_items ii
            where ii.canonical_url = entry.source_url and ii.canonical_url is not null
              and coalesce(array_length(ii.phone_hashes, 1), 0) > 0
          )
        )
      ))
  ), matching as materialized (
    select f.kind,f.id,f.original_sort_at,f.pin,f.contact_kind,f.source_url,f.locality_id,
      f.sort_at,f.key,f.is_test,f.rank_score,
      coalesce(case sort_mode
        when 'recommended' then -f.rank_score
        when 'fresh' then 0
        when 'monthly_asc' then f.monthly
        when 'monthly_desc' then -f.monthly
        when 'signing_asc' then f.signing
        when 'signing_desc' then -f.signing
      end, 'Infinity'::numeric) as sort_value
    from filtered f
    where not monthly_budget or (
      f.monthly is not null
      and (not (filters ? 'min_rent') or f.monthly >= (filters->>'min_rent')::integer)
      and (not (filters ? 'max_rent') or f.monthly <= (filters->>'max_rent')::integer)
    )
  ), ordered as materialized (
    select * from matching
    where cursor_at is null
      or sort_value > cursor_sort_value
      or (sort_value = cursor_sort_value and (sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)))
    order by sort_value, sort_at desc, key
    limit case when include_pins and cursor_at is null then 2001 else batch_size+1 end
  ), card_page as (
    select * from ordered order by sort_value, sort_at desc, key limit batch_size
  ), pin_page as (
    select * from ordered order by sort_value, sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(
      private.catalog_card(row(c.kind,c.id,coalesce(l.title,p.title),coalesce(l.category,p.category),
        coalesce(l.point,p.point),coalesce(l.precision,p.precision),loc.name,
        f.rent_inr,l.rent_basis,coalesce(l.is_demo,p.is_demo),l.is_broker,l.bhk,l.pg_sharing,l.gender,l.furnishing,
        l.available_on,l.diet,l.no_smoking,l.no_alcohol,l.attached_washroom,l.vibe,c.original_sort_at,
        c.contact_kind,c.source_url,null,l.posted_at,l.bumped_at,l.last_confirmed_at,c.locality_id
      )::private.catalog_entries,l.homepage_featured_at,f.cost_complete,f.charges,f.approved_thumbnail_key)
       || case when actor_is_dev then jsonb_build_object('platform', private.catalog_platform(c.source_url), 'is_test', c.is_test) else '{}'::jsonb end
      order by sort_value, sort_at desc, key
    ) from card_page c
      join private.localities loc on loc.id=c.locality_id
      left join private.properties p on c.kind='place' and p.id=c.id
      left join private.listings l on c.kind='vacancy' and l.id=c.id
      left join private.listing_catalog_facts f on f.listing_id=l.id), '[]'),
    'pins', case when include_pins and cursor_value is null then coalesce((
      select jsonb_agg(pin order by sort_value, sort_at desc, key)
      from pin_page
    ), '[]') else '[]'::jsonb end,
    'pins_truncated', case when include_pins and cursor_value is null then (select count(*) > 2000 from ordered) else false end,
    'total_vacancies', case when cursor_value is null then (select count(*) filter (where kind = 'vacancy') from matching) end,
    'total_places', case when cursor_value is null then (select count(*) filter (where kind = 'place') from matching) end,
    'next_cursor', case when (select count(*) > batch_size from ordered) then (
      select jsonb_build_object('sort_at', sort_at, 'rank_score', rank_score, 'key', key, 'scope', scope)
        || case when sort_mode in ('recommended','fresh') then '{}'::jsonb
             else jsonb_build_object('sort_value', nullif(sort_value, 'Infinity'::numeric)) end
      from card_page order by sort_value desc, sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

alter function public.discover(jsonb) owner to postgres;
notify pgrst, 'reload schema';
