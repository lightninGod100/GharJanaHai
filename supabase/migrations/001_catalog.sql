create extension if not exists postgis with schema extensions;

create schema private;
revoke all on schema private from public, anon, authenticated;

create type private.catalog_category as enum ('room', 'flat', 'pg');
create type private.pin_precision as enum ('exact_society', 'approx_area');
create type private.rent_basis as enum ('bed', 'room', 'flat');
create type private.diet as enum ('veg_only', 'veg_preferred', 'no_restriction');
create type private.gender as enum ('male', 'female', 'any');
create type private.furnishing as enum ('unfurnished', 'semi_furnished', 'furnished');
create type private.vibe as enum ('peaceful', 'balanced', 'social');
create type private.contact_kind as enum ('tenant_request', 'source_url', 'poster_permission');
create type private.charge_type as enum ('rent', 'maintenance', 'deposit', 'setup', 'brokerage');
create type private.charge_state as enum ('amount', 'included', 'zero', 'unknown');
create type private.charge_due as enum ('signing', 'later', 'monthly');

create table private.cities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  public_enabled boolean not null default false
);
create table private.localities (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references private.cities,
  name text not null,
  aliases text[] not null default '{}',
  representative_point extensions.geometry(Point, 4326),
  unique (city_id, name)
);
create table private.properties (
  id uuid primary key default gen_random_uuid(),
  locality_id uuid not null references private.localities,
  title text not null,
  category private.catalog_category not null default 'pg',
  point extensions.geometry(Point, 4326) not null,
  precision private.pin_precision not null,
  is_public boolean not null default false,
  is_demo boolean not null default false,
  first_seen_at timestamptz not null default now(),
  source_key text unique,
  unique (id, category, locality_id)
);
create table private.listings (
  id uuid primary key default gen_random_uuid(),
  property_id uuid,
  locality_id uuid not null references private.localities,
  owner_id uuid references auth.users on delete cascade,
  title text not null,
  category private.catalog_category not null,
  source_kind text not null check (source_kind in ('tenant', 'curated', 'shared')),
  point extensions.geometry(Point, 4326) not null,
  precision private.pin_precision not null,
  rent_basis private.rent_basis,
  bhk smallint check (bhk >= 0),
  pg_sharing smallint check (pg_sharing > 0),
  gender private.gender,
  furnishing private.furnishing,
  available_on date,
  diet private.diet,
  no_smoking boolean,
  no_alcohol boolean,
  attached_washroom boolean,
  vibe private.vibe,
  is_broker boolean,
  is_demo boolean not null default false,
  state text not null default 'draft' check (state in ('draft', 'published', 'taken', 'unpublished')),
  posted_at timestamptz,
  bumped_at timestamptz,
  last_confirmed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  expires_at timestamptz,
  check (state <> 'published' or expires_at is not null),
  check (source_kind <> 'tenant' or owner_id is not null),
  foreign key (property_id, category, locality_id) references private.properties (id, category, locality_id)
);
create table private.listing_charges (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references private.listings on delete cascade,
  type private.charge_type not null,
  state private.charge_state not null,
  amount_inr integer check (amount_inr >= 0),
  due private.charge_due,
  multiplier_months numeric(8,3) check (multiplier_months > 0),
  multiplier_basis private.rent_basis,
  first_payment_at_signing boolean,
  evidence text,
  check ((state = 'amount' and (amount_inr is not null or multiplier_months is not null))
      or (state <> 'amount' and amount_inr is null and multiplier_months is null)),
  check (multiplier_basis is null or multiplier_months is not null),
  check (first_payment_at_signing is null or due = 'monthly'),
  check (type <> 'rent' or (due = 'monthly' and multiplier_months is null))
);
create unique index listing_monthly_rent_idx on private.listing_charges(listing_id) where type = 'rent';
create index listing_charges_listing_idx on private.listing_charges(listing_id);

create table private.contact_methods (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  channel text not null check (channel in ('whatsapp', 'telegram', 'linkedin', 'instagram')),
  handle text not null check (length(trim(handle)) > 0),
  revoked_at timestamptz
);
create table private.contact_paths (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references private.listings on delete cascade,
  kind private.contact_kind not null,
  contact_method_id uuid references private.contact_methods on delete cascade,
  source_url text,
  source_access text,
  poster_contact text,
  verified_at timestamptz,
  revoked_at timestamptz,
  check (source_url is null or source_url ~ '^https://[^[:space:]]+$'),
  check (
    (kind = 'tenant_request' and contact_method_id is not null and source_url is null and poster_contact is null)
    or (kind = 'source_url' and contact_method_id is null and source_url is not null and poster_contact is null)
    or (kind = 'poster_permission' and contact_method_id is null and source_url is null
        and length(trim(coalesce(poster_contact, ''))) > 0)
  )
);
create index contact_paths_live_idx on private.contact_paths(listing_id) where revoked_at is null and verified_at is not null;
create index properties_point_idx on private.properties using gist(point);
create index listings_point_idx on private.listings using gist(point);
create index listings_property_idx on private.listings(property_id) where property_id is not null;
create index listings_state_expiry_idx on private.listings(state, expires_at);
create index listings_owner_idx on private.listings(owner_id);
create index listings_locality_idx on private.listings(locality_id);
create index properties_locality_idx on private.properties(locality_id);

-- A non-login role can read only the projection inputs and has no mutation grants.
create role gjh_catalog_reader nologin;
grant gjh_catalog_reader to postgres;
grant usage on schema private, extensions to gjh_catalog_reader;
grant select on private.cities, private.localities, private.properties, private.listings to gjh_catalog_reader;
grant select (id, listing_id, type, state, amount_inr, due, multiplier_months, multiplier_basis, first_payment_at_signing)
  on private.listing_charges to gjh_catalog_reader;
grant select (id, owner_id, revoked_at) on private.contact_methods to gjh_catalog_reader;
grant select (id, listing_id, kind, contact_method_id, source_url, source_access, verified_at, revoked_at)
  on private.contact_paths to gjh_catalog_reader;
do $$
declare
  relation text;
begin
  foreach relation in array array['cities', 'localities', 'properties', 'listings', 'listing_charges', 'contact_methods', 'contact_paths']
  loop
    execute format('alter table private.%I enable row level security', relation);
    execute format('create policy catalog_reader on private.%I for select to gjh_catalog_reader using (true)', relation);
  end loop;
end
$$;

create view private.visible_vacancies as
select l.*, locality.name as locality,
  coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
  path.kind as contact_kind, path.source_url, path.source_access,
  case rent.state when 'zero' then 0 when 'amount' then rent.amount_inr end as rent_inr
from private.listings as l
join private.localities as locality on locality.id = l.locality_id
join private.cities as city on city.id = locality.city_id
join lateral (
  select cp.kind, cp.source_url, cp.source_access
  from private.contact_paths as cp
  left join private.contact_methods as cm on cm.id = cp.contact_method_id
  where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null
    and (cp.kind <> 'tenant_request' or (cm.owner_id = l.owner_id and cm.revoked_at is null))
  order by (cp.kind = 'tenant_request') desc, cp.verified_at desc, cp.id
  limit 1
) as path on true
left join private.listing_charges as rent on rent.listing_id = l.id and rent.type = 'rent'
where city.slug = 'pune' and city.public_enabled and l.state = 'published' and l.expires_at > now();

create view private.catalog_entries as
select 'vacancy'::text as kind, v.id, v.title, v.category, v.point, v.precision, v.locality,
  v.rent_inr, v.rent_basis, v.is_demo, v.is_broker, v.bhk, v.pg_sharing, v.gender,
  v.furnishing, v.available_on, v.diet, v.no_smoking, v.no_alcohol,
  v.attached_washroom, v.vibe, v.sort_at, v.contact_kind, v.source_url, v.source_access,
  v.posted_at, v.bumped_at, v.last_confirmed_at
from private.visible_vacancies as v
union all
select 'place', p.id, p.title, p.category, p.point, p.precision, locality.name,
  null, null, p.is_demo, null, null, null, null, null, null, null, null, null, null, null,
  p.first_seen_at, null, null, null, null, null, null
from private.properties as p
join private.localities as locality on locality.id = p.locality_id
join private.cities as city on city.id = locality.city_id
where city.slug = 'pune' and city.public_enabled and p.category = 'pg' and p.is_public
  and not exists (select 1 from private.visible_vacancies as v where v.property_id = p.id);

-- Temporary owner privileges permit changing function and projection ownership in this migration.
grant create on schema private, public to gjh_catalog_reader;
alter view private.visible_vacancies owner to gjh_catalog_reader;
alter view private.catalog_entries owner to gjh_catalog_reader;

create function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'cost_complete', entry.rent_inr is not null and entry.rent_basis is not null,
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at
)
$$;

create function public.discover(p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  bounds jsonb := p_query->'extent';
  filters jsonb := coalesce(p_query->'filters', '{}'::jsonb);
  requested_category private.catalog_category := (p_query->>'category')::private.catalog_category;
  batch_size integer := coalesce((p_query->>'page_size')::integer, 50);
  cursor_value jsonb := nullif(p_query->'cursor', 'null'::jsonb);
  cursor_at timestamptz;
  cursor_key text;
  scope jsonb;
  west float8;
  south float8;
  east float8;
  north float8;
  viewport extensions.geometry;
  result jsonb;
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or (p_query - array['extent', 'filters', 'category', 'page_size', 'cursor']) <> '{}'::jsonb
    or jsonb_typeof(bounds) is distinct from 'array'
    or jsonb_typeof(filters) is distinct from 'object'
  then raise exception using errcode = '22023', message = 'Invalid catalog query'; end if;

  if jsonb_array_length(bounds) <> 4
    or exists (select 1 from jsonb_array_elements(bounds) as value where jsonb_typeof(value) <> 'number')
    or batch_size not between 1 and 50
    or (filters - array['min_rent','max_rent','bhk','pg_sharing','gender','furnishing','move_in_by',
        'show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom','vibe']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid catalog filters or extent'; end if;

  if exists (
    select 1 from jsonb_each(filters) as f(key, value)
    where case
      when f.key = any(array['min_rent','max_rent','bhk','pg_sharing']) then
        jsonb_typeof(f.value) <> 'number' or (f.value #>> '{}') !~ '^[0-9]{1,9}$'
      when f.key = any(array['show_brokers','veg_only','no_smoking','no_alcohol','attached_washroom']) then
        jsonb_typeof(f.value) <> 'boolean'
      when f.key = 'move_in_by' then (f.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or jsonb_typeof(f.value) <> 'string'
      else jsonb_typeof(f.value) <> 'string'
    end
  ) or coalesce((filters->>'min_rent')::integer < 0, false)
    or coalesce((filters->>'min_rent')::integer > (filters->>'max_rent')::integer, false)
  then raise exception using errcode = '22023', message = 'Invalid catalog filter value'; end if;

  west := (bounds->>0)::float8;
  south := (bounds->>1)::float8;
  east := (bounds->>2)::float8;
  north := (bounds->>3)::float8;
  if not (west >= -180 and east <= 180 and south >= -90 and north <= 90
    and east > west and north > south and east - west <= 1 and north - south <= 1)
  then raise exception using errcode = '22023', message = 'Viewport exceeds catalog bounds'; end if;
  viewport := extensions.st_makeenvelope(west, south, east, north, 4326);
  scope := jsonb_build_object('extent', bounds, 'filters', filters, 'category', requested_category);
  if cursor_value is not null then
    if jsonb_typeof(cursor_value) is distinct from 'object' or cursor_value->'scope' is distinct from scope
      or coalesce(cursor_value->>'key', '') !~ '^(place|vacancy):[0-9a-f-]{36}$'
      or cursor_value->>'sort_at' is null
    then raise exception using errcode = '22023', message = 'Cursor does not match catalog query'; end if;
    cursor_at := (cursor_value->>'sort_at')::timestamptz;
    cursor_key := cursor_value->>'key';
  end if;

  with matching as not materialized (
    select entry as card, entry.sort_at, entry.kind || ':' || entry.id::text as key
    from private.catalog_entries as entry
    where entry.point operator(extensions.&&) viewport
      and (requested_category is null or entry.category = requested_category)
      and (coalesce((filters->>'show_brokers')::boolean, false) or entry.is_broker is distinct from true)
      and (not (filters ? 'min_rent') or entry.rent_inr >= (filters->>'min_rent')::integer)
      and (not (filters ? 'max_rent') or entry.rent_inr <= (filters->>'max_rent')::integer)
      and (not (filters ? 'bhk') or entry.bhk = (filters->>'bhk')::integer)
      and (not (filters ? 'pg_sharing') or entry.pg_sharing = (filters->>'pg_sharing')::integer)
      and (not (filters ? 'gender') or entry.gender = (filters->>'gender')::private.gender
           or entry.gender = 'any')
      and (not (filters ? 'furnishing') or entry.furnishing = (filters->>'furnishing')::private.furnishing)
      and (not (filters ? 'move_in_by') or entry.available_on <= (filters->>'move_in_by')::date)
      and (not coalesce((filters->>'veg_only')::boolean, false) or entry.diet = 'veg_only')
      and (not coalesce((filters->>'no_smoking')::boolean, false) or entry.no_smoking)
      and (not coalesce((filters->>'no_alcohol')::boolean, false) or entry.no_alcohol)
      and (not coalesce((filters->>'attached_washroom')::boolean, false) or entry.attached_washroom)
      and (not (filters ? 'vibe') or entry.vibe = (filters->>'vibe')::private.vibe)
  ), card_batch as materialized (
    select * from matching
    where cursor_at is null or sort_at < cursor_at or (sort_at = cursor_at and key > cursor_key)
    order by sort_at desc, key
    limit batch_size + 1
  ), card_page as (
    select * from card_batch order by sort_at desc, key limit batch_size
  ), pin_batch as materialized (
    select * from matching order by sort_at desc, key limit 2001
  ), pin_page as (
    select * from pin_batch order by sort_at desc, key limit 2000
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(private.catalog_card(card) order by sort_at desc, key) from card_page), '[]'),
    'pins', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', (card).kind, 'id', (card).id, 'title', (card).title, 'category', (card).category,
      'point', jsonb_build_array(extensions.st_x((card).point), extensions.st_y((card).point)),
      'precision', (card).precision, 'rent_inr', (card).rent_inr, 'rent_basis', (card).rent_basis
    ) order by sort_at desc, key) from pin_page), '[]'),
    'pins_truncated', (select count(*) > 2000 from pin_batch),
    'next_cursor', case when (select count(*) > batch_size from card_batch) then (
      select jsonb_build_object('sort_at', sort_at, 'key', key, 'scope', scope)
      from card_page order by sort_at asc, key desc limit 1
    ) end
  ) into result;
  return result;
end
$$;

create function public.listing_detail(p_ref jsonb)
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
    'source_access', entry.source_access,
    'charges', case when entry.kind = 'vacancy' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', c.type, 'amount_inr', c.amount_inr, 'state', c.state, 'due', c.due,
        'multiplier_months', c.multiplier_months, 'multiplier_basis', c.multiplier_basis,
        'first_payment_at_signing', c.first_payment_at_signing
      ) order by c.type, c.due, c.id)
      from private.listing_charges as c where c.listing_id = entry.id
    ), '[]') else '[]'::jsonb end
  );
end
$$;

alter function private.catalog_card(private.catalog_entries) owner to gjh_catalog_reader;
alter function public.discover(jsonb) owner to gjh_catalog_reader;
alter function public.listing_detail(jsonb) owner to gjh_catalog_reader;
revoke create on schema private, public from gjh_catalog_reader;
revoke all on function private.catalog_card(private.catalog_entries) from public, anon, authenticated;
revoke all on function public.discover(jsonb), public.listing_detail(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.discover(jsonb), public.listing_detail(jsonb) to anon, authenticated;
