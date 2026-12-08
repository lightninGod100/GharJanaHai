-- A stated rent is insufficient when any recurring or up-front charge is unresolved.
create function private.catalog_cost_complete(entry private.catalog_entries)
returns boolean language sql stable set search_path = '' as $$
select entry.rent_inr is not null and entry.rent_basis is not null and (
  select count(distinct c.type) = 5 and coalesce(bool_and(coalesce(
    c.state in ('included', 'zero')
    or c.amount_inr = 0
    or c.due = 'later'
    or (
      (c.amount_inr is not null or (c.multiplier_months is not null and c.multiplier_basis = entry.rent_basis))
      and (c.due = 'signing' or (c.due = 'monthly' and c.first_payment_at_signing is not null))
    )
  , false)), false)
  from private.listing_charges as c
  where c.listing_id = entry.id
)
$$;

grant create on schema private to gjh_catalog_reader;
alter function private.catalog_cost_complete(private.catalog_entries) owner to gjh_catalog_reader;
revoke create on schema private from gjh_catalog_reader;
revoke all on function private.catalog_cost_complete(private.catalog_entries) from public, anon, authenticated;

create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'cost_complete', private.catalog_cost_complete(entry),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at
)
$$;
