create type private.hunt_status as enum (
  'shortlisted', 'contacted', 'visit_scheduled', 'visited', 'finalized', 'rejected'
);

create table private.hunt_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  create_key uuid,
  source_kind text check (source_kind in ('vacancy', 'place')),
  source_id uuid,
  listing_id uuid references private.listings on delete set null,
  property_id uuid references private.properties on delete set null,
  snapshot jsonb,
  title text not null check (length(btrim(title)) between 1 and 180),
  category private.catalog_category not null,
  city text not null check (length(btrim(city)) between 1 and 120),
  point extensions.geometry(Point, 4326),
  notes text not null default '' check (length(notes) <= 4000),
  visit_date date,
  status private.hunt_status not null default 'shortlisted',
  rent_basis private.rent_basis,
  charges jsonb not null default '[]' check (jsonb_typeof(charges) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, source_kind, source_id),
  unique (owner_id, create_key),
  check ((source_kind is null) = (source_id is null)),
  check ((source_kind is null) = (snapshot is null))
);
create index hunt_items_owner_status_idx on private.hunt_items (owner_id, status, updated_at desc);
create index hunt_items_listing_idx on private.hunt_items (listing_id) where listing_id is not null;
create index hunt_items_property_idx on private.hunt_items (property_id) where property_id is not null;

create role gjh_hunt_writer nologin;
grant gjh_hunt_writer to postgres;
grant usage on schema private, public, auth, extensions to gjh_hunt_writer;
grant create on schema private, public to gjh_hunt_writer;
grant execute on function auth.uid(), public.listing_detail(jsonb) to gjh_hunt_writer;
revoke all on private.hunt_items from public, anon, authenticated;
grant select, insert, update on private.hunt_items to gjh_hunt_writer;
alter table private.hunt_items enable row level security;
create policy hunt_owner_read on private.hunt_items for select to gjh_hunt_writer
  using (owner_id = (select auth.uid()));
create policy hunt_owner_create on private.hunt_items for insert to gjh_hunt_writer
  with check (owner_id = (select auth.uid()));
create policy hunt_owner_change on private.hunt_items for update to gjh_hunt_writer
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create function private.hunt_item_json(item private.hunt_items)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', item.id, 'title', item.title, 'category', item.category, 'city', item.city,
    'point', case when item.point is not null then
      jsonb_build_array(extensions.st_x(item.point), extensions.st_y(item.point)) end,
    'notes', item.notes, 'visit_date', item.visit_date, 'status', item.status,
    'rent_basis', item.rent_basis, 'charges', item.charges, 'snapshot', item.snapshot,
    'source_ref', case when item.source_id is not null then
      jsonb_build_object('kind', item.source_kind, 'id', item.source_id) end
  )
$$;

create function private.hunt_point(p_point jsonb)
returns extensions.geometry language plpgsql immutable set search_path = '' as $$
declare
  x double precision;
  y double precision;
begin
  if p_point is null or p_point = 'null'::jsonb then return null; end if;
  if jsonb_typeof(p_point) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Provide longitude and latitude';
  end if;
  if jsonb_array_length(p_point) <> 2 or jsonb_typeof(p_point->0) is distinct from 'number'
    or jsonb_typeof(p_point->1) is distinct from 'number' then
    raise exception using errcode = '22023', message = 'Provide longitude and latitude';
  end if;
  x := (p_point->>0)::double precision;
  y := (p_point->>1)::double precision;
  if x not between -180 and 180 or y not between -90 and 90 then
    raise exception using errcode = '22023', message = 'Pin is outside valid coordinates';
  end if;
  return extensions.st_setsrid(extensions.st_makepoint(x, y), 4326);
end
$$;

create function private.hunt_charges(p_charges jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  charge jsonb;
  rent_count integer := 0;
begin
  if jsonb_typeof(p_charges) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid charges';
  end if;
  if jsonb_array_length(p_charges) > 32 then
    raise exception using errcode = '22023', message = 'Too many charges';
  end if;
  for charge in select value from jsonb_array_elements(p_charges) loop
    if jsonb_typeof(charge) is distinct from 'object' then
      raise exception using errcode = '22023', message = 'Invalid charge';
    end if;
    if (charge - array['type','state','amount_inr','due','multiplier_months','multiplier_basis','first_payment_at_signing']) <> '{}'::jsonb
      or not (charge ?& array['type','state','amount_inr','due','multiplier_months','multiplier_basis','first_payment_at_signing'])
      or coalesce(charge->>'type', '') not in ('rent','maintenance','deposit','setup','brokerage')
      or coalesce(charge->>'state', '') not in ('amount','included','zero','unknown')
      or (charge->>'due' is not null and charge->>'due' not in ('signing','later','monthly'))
      or (charge->>'multiplier_basis' is not null and charge->>'multiplier_basis' not in ('bed','room','flat'))
      or jsonb_typeof(charge->'first_payment_at_signing') not in ('boolean','null')
      or (charge->>'first_payment_at_signing' is not null and charge->>'due' is distinct from 'monthly')
      or (charge->>'multiplier_basis' is not null and charge->>'multiplier_months' is null)
      or ((charge->>'state' = 'amount') is distinct from
          (charge->>'amount_inr' is not null or charge->>'multiplier_months' is not null))
    then raise exception using errcode = '22023', message = 'Invalid charge'; end if;

    if charge->>'amount_inr' is not null and
      (jsonb_typeof(charge->'amount_inr') <> 'number' or charge->>'amount_inr' !~ '^[0-9]{1,9}$')
    then raise exception using errcode = '22023', message = 'Invalid charge amount'; end if;

    if charge->>'multiplier_months' is not null then
      if jsonb_typeof(charge->'multiplier_months') <> 'number'
        or (charge->>'multiplier_months')::numeric not between 0.001 and 99999.999
      then raise exception using errcode = '22023', message = 'Invalid rent multiplier'; end if;
    end if;

    if charge->>'type' = 'rent' then
      rent_count := rent_count + 1;
      if rent_count > 1 or charge->>'due' is distinct from 'monthly' or charge->>'multiplier_months' is not null then
        raise exception using errcode = '22023', message = 'Specify monthly rent once';
      end if;
    end if;
  end loop;
  return p_charges;
end
$$;

create function public.save_listing(p_ref jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  original jsonb;
  item_id uuid;
  original_id uuid;
  original_kind text;
begin
  if actor is null then raise exception using errcode = '42501', message = 'Sign in required'; end if;
  original := public.listing_detail(p_ref);
  original_id := (p_ref->>'id')::uuid;
  original_kind := p_ref->>'kind';
  if original is null then
    select id into item_id from private.hunt_items
      where owner_id = actor and source_kind = original_kind and source_id = original_id;
    if item_id is not null then return jsonb_build_object('id', item_id); end if;
    raise exception using errcode = 'PGRST', message = '{"code":"HUNT_SOURCE_UNAVAILABLE","message":"Listing is unavailable"}',
      detail = '{"status":404}';
  end if;

  insert into private.hunt_items (owner_id, source_id, source_kind, listing_id, property_id, snapshot,
    title, category, city, point, rent_basis, charges)
  values (actor, original_id, original_kind,
    case when original_kind = 'vacancy' then original_id end,
    case when original_kind = 'place' then original_id end, original,
    original->>'title', (original->>'category')::private.catalog_category, 'Pune', private.hunt_point(original->'point'),
    (original->>'rent_basis')::private.rent_basis, original->'charges')
  on conflict (owner_id, source_kind, source_id) do nothing returning id into item_id;

  if item_id is null then
    select id into strict item_id from private.hunt_items
      where owner_id = actor and source_kind = original_kind and source_id = original_id;
  end if;
  return jsonb_build_object('id', item_id);
end
$$;

create function public.save_hunt(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  existing private.hunt_items;
  item_id uuid;
  request_key uuid;
  input jsonb;
  item_point extensions.geometry;
  item_charges jsonb;
begin
  if actor is null then raise exception using errcode = '42501', message = 'Sign in required'; end if;
  if jsonb_typeof(p_item) is distinct from 'object' or
    (p_item - array['id','create_key','title','category','city','point','notes','visit_date','status','rent_basis','charges']) <> '{}'::jsonb
  then raise exception using errcode = '22023', message = 'Invalid hunt item'; end if;

  if p_item->>'id' is not null then
    if p_item ? 'create_key' then raise exception using errcode = '22023', message = 'Create key can only be used for new leads'; end if;
    item_id := (p_item->>'id')::uuid;
    select * into existing from private.hunt_items where id = item_id and owner_id = actor for update;
    if not found then
      raise exception using errcode = 'PGRST', message = '{"code":"HUNT_NOT_FOUND","message":"Private lead was not found"}',
        detail = '{"status":404}';
    end if;
    input := private.hunt_item_json(existing) || p_item;
  else
    request_key := (p_item->>'create_key')::uuid;
    input := jsonb_build_object('notes', '', 'status', 'shortlisted', 'charges', '[]'::jsonb) || p_item;
  end if;

  if jsonb_typeof(input->'title') is distinct from 'string' or length(btrim(input->>'title')) not between 1 and 180
     or jsonb_typeof(input->'city') is distinct from 'string' or length(btrim(input->>'city')) not between 1 and 120
     or jsonb_typeof(input->'notes') is distinct from 'string' or length(input->>'notes') > 4000
  then raise exception using errcode = '22023', message = 'Provide a title and city and keep notes under 4,000 characters'; end if;

  item_point := private.hunt_point(input->'point');
  item_charges := private.hunt_charges(input->'charges');
  if item_id is null then
    insert into private.hunt_items (owner_id, create_key, title, category, city, point, notes, visit_date, status, rent_basis, charges)
    values (actor, request_key, btrim(input->>'title'), (input->>'category')::private.catalog_category,
      btrim(input->>'city'), item_point, input->>'notes', (input->>'visit_date')::date,
      (input->>'status')::private.hunt_status, (input->>'rent_basis')::private.rent_basis, item_charges)
    on conflict (owner_id, create_key) do nothing returning id into item_id;
    if item_id is null then
      select id into strict item_id from private.hunt_items where owner_id = actor and create_key = request_key;
    end if;
  else
    update private.hunt_items set title = btrim(input->>'title'), category = (input->>'category')::private.catalog_category,
      city = btrim(input->>'city'), point = item_point, notes = input->>'notes', visit_date = (input->>'visit_date')::date,
      status = (input->>'status')::private.hunt_status, rent_basis = (input->>'rent_basis')::private.rent_basis,
      charges = item_charges, updated_at = now()
    where id = item_id and owner_id = actor;
  end if;
  return jsonb_build_object('id', item_id);
end
$$;

create function public.get_hunt(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.hunt_item_json(item)
  from private.hunt_items as item where item.id = p_id and item.owner_id = auth.uid()
$$;

create function public.list_hunt()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.hunt_item_json(item) order by item.updated_at desc, item.id), '[]'::jsonb)
  from private.hunt_items as item where item.owner_id = auth.uid()
$$;

alter function private.hunt_item_json(private.hunt_items) owner to gjh_hunt_writer;
alter function private.hunt_point(jsonb) owner to gjh_hunt_writer;
alter function private.hunt_charges(jsonb) owner to gjh_hunt_writer;
alter function public.save_listing(jsonb) owner to gjh_hunt_writer;
alter function public.save_hunt(jsonb) owner to gjh_hunt_writer;
alter function public.get_hunt(uuid) owner to gjh_hunt_writer;
alter function public.list_hunt() owner to gjh_hunt_writer;
revoke create on schema private, public from gjh_hunt_writer;
revoke all on function private.hunt_item_json(private.hunt_items), private.hunt_point(jsonb),
  private.hunt_charges(jsonb) from public, anon, authenticated;
revoke all on function public.save_listing(jsonb), public.save_hunt(jsonb),
  public.get_hunt(uuid), public.list_hunt() from public, anon, authenticated, service_role;
grant execute on function public.save_listing(jsonb), public.save_hunt(jsonb),
  public.get_hunt(uuid), public.list_hunt() to authenticated;
