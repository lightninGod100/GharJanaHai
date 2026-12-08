-- Managed Supabase does not grant the custom role usage on auth's schema.
-- PostgREST sets verified request claims before entering these RPCs.
create function private.hunt_actor()
returns uuid language sql stable set search_path = '' as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
$$;

alter function private.hunt_actor() owner to postgres;
revoke all on function private.hunt_actor() from public, anon, authenticated;
grant execute on function private.hunt_actor() to gjh_hunt_writer;

alter policy hunt_owner_read on private.hunt_items using (owner_id = (select private.hunt_actor()));
alter policy hunt_owner_create on private.hunt_items with check (owner_id = (select private.hunt_actor()));
alter policy hunt_owner_change on private.hunt_items using (owner_id = (select private.hunt_actor()))
  with check (owner_id = (select private.hunt_actor()));

create or replace function public.save_listing(p_ref jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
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

create or replace function public.save_hunt(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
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

create or replace function public.get_hunt(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.hunt_item_json(item)
  from private.hunt_items as item where item.id = p_id and item.owner_id = private.hunt_actor()
$$;

create or replace function public.list_hunt()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.hunt_item_json(item) order by item.updated_at desc, item.id), '[]'::jsonb)
  from private.hunt_items as item where item.owner_id = private.hunt_actor()
$$;
