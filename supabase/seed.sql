-- Hosted development only. Names and prices are fictional, and no offer can be contacted.
do $$
declare
  pune uuid := '40000000-0000-4000-8000-000000000001';
  kharadi uuid := '30000000-0000-4000-8000-000000000001';
  wakad uuid := '30000000-0000-4000-8000-000000000002';
  baner uuid := '30000000-0000-4000-8000-000000000003';
  owner uuid := '50000000-0000-4000-8000-000000000001';
  method uuid := '60000000-0000-4000-8000-000000000001';
  confirmed timestamptz := now() - interval '2 hours';
begin
  insert into private.cities (id, slug, name, public_enabled) values (pune, 'pune', 'Pune', true)
  on conflict (id) do nothing;

  insert into private.localities (id, city_id, name, representative_point) values
    (kharadi, pune, 'Kharadi', extensions.st_setsrid(extensions.st_makepoint(73.949, 18.552), 4326)),
    (wakad, pune, 'Wakad', extensions.st_setsrid(extensions.st_makepoint(73.767, 18.600), 4326)),
    (baner, pune, 'Baner', extensions.st_setsrid(extensions.st_makepoint(73.782, 18.557), 4326))
  on conflict (id) do nothing;

  insert into private.properties (id, locality_id, title, point, precision, is_public, is_demo, first_seen_at)
  values ('20000000-0000-4000-8000-000000000001', baner, 'Baner PG place',
    extensions.st_setsrid(extensions.st_makepoint(73.781, 18.561), 4326), 'approx_area', true, true, confirmed)
  on conflict (id) do update set first_seen_at = excluded.first_seen_at;

  -- Synthetic tenant owns the test contact method but has no password or sign-in identity.
  insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (owner, 'authenticated', 'authenticated', 'catalog-slice1-fixture@example.invalid', '{}', '{}', now(), now())
  on conflict (id) do nothing;

  insert into private.contact_methods (id, owner_id, channel, handle) values (method, owner, 'telegram', 'catalog-demo-no-contact')
  on conflict (id) do nothing;

  insert into private.listings (
    id, locality_id, owner_id, title, category, source_kind, point, precision, rent_basis,
    bhk, pg_sharing, gender, furnishing, available_on, diet, no_smoking, no_alcohol, attached_washroom,
    vibe, is_broker, is_demo, state, posted_at, last_confirmed_at, expires_at
  )
  select
    ('10000000-0000-4000-8000-' || lpad(f.n::text, 12, '0'))::uuid,
    f.locality_id, case when f.n = 1 then owner end, f.title, f.category::private.catalog_category,
    case when f.n = 1 then 'tenant' else 'curated' end,
    extensions.st_setsrid(extensions.st_makepoint(f.lng, f.lat), 4326),
    case when f.n = 1 then 'exact_society'::private.pin_precision else 'approx_area'::private.pin_precision end,
    f.basis::private.rent_basis, f.bhk, f.sharing, f.gender::private.gender, f.furnishing::private.furnishing,
    current_date, f.diet::private.diet, f.no_smoking, f.no_alcohol, f.washroom, f.vibe::private.vibe,
    f.n = 2, true, 'published', confirmed - interval '1 day', confirmed,
    case when f.n = 6 then confirmed - interval '1 hour' else confirmed + interval '14 days' end
  from (values
    (1, kharadi, 'Kharadi room', 'room', 73.951, 18.549, 'room', 2, null, 'any', 'semi_furnished', 'veg_only', true, true, true, 'peaceful'),
    (2, baner, 'Baner flat', 'flat', 73.779, 18.554, 'flat', 3, null, 'any', 'unfurnished', null, true, null, false, 'balanced'),
    (3, kharadi, 'Kharadi PG', 'pg', 73.955, 18.556, 'bed', null, 2, 'female', 'furnished', null, null, null, null, null),
    (4, kharadi, 'Uncontactable fixture', 'room', 73.946, 18.554, 'room', 2, null, 'any', 'furnished', null, null, null, null, null),
    (5, kharadi, 'Revoked fixture', 'room', 73.943, 18.557, 'room', 2, null, 'any', 'furnished', null, null, null, null, null),
    (6, kharadi, 'Expired fixture', 'room', 73.941, 18.558, 'room', 2, null, 'any', 'furnished', null, null, null, null, null),
    (7, wakad, 'Wakad room', 'room', 73.770, 18.602, 'room', 2, null, 'any', 'semi_furnished', 'veg_preferred', true, true, true, 'peaceful')
  ) as f(n, locality_id, title, category, lng, lat, basis, bhk, sharing, gender, furnishing, diet, no_smoking, no_alcohol, washroom, vibe)
  on conflict (id) do update set last_confirmed_at = excluded.last_confirmed_at, expires_at = excluded.expires_at;

  insert into private.contact_paths (
    id, listing_id, kind, contact_method_id, poster_contact, verified_at, revoked_at
  )
  select ('70000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
    ('10000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
    case when n = 1 then 'tenant_request'::private.contact_kind else 'poster_permission'::private.contact_kind end,
    case when n = 1 then method end,
    case when n <> 1 then 'synthetic-permission-fixture-only' end, confirmed,
    case when n = 5 then confirmed end
  from unnest(array[1,2,3,5,6,7]) as n
  on conflict (id) do nothing;

  insert into private.listing_charges (
    id, listing_id, type, state, amount_inr, due, multiplier_months, multiplier_basis, first_payment_at_signing
  )
  select ('80000000-0000-4000-8000-' || lpad(c.n::text, 12, '0'))::uuid,
    ('10000000-0000-4000-8000-' || lpad(c.listing::text, 12, '0'))::uuid,
    c.type::private.charge_type, c.state::private.charge_state, c.amount_inr, c.due::private.charge_due,
    c.multiplier_months, c.multiplier_basis::private.rent_basis, c.first_payment_at_signing
  from (values
    (1, 1, 'rent', 'amount', 12000, 'monthly', null, null, true),
    (2, 1, 'maintenance', 'included', null, 'monthly', null, null, null),
    (3, 1, 'deposit', 'amount', null, 'signing', 2, 'room', null),
    (4, 1, 'setup', 'zero', null, 'later', null, null, null),
    (5, 1, 'brokerage', 'zero', null, 'signing', null, null, null),
    (6, 2, 'rent', 'amount', 29000, 'monthly', null, null, true),
    (7, 2, 'maintenance', 'amount', 1500, 'monthly', null, null, true),
    (8, 2, 'deposit', 'amount', 20000, 'signing', null, null, null),
    (9, 2, 'deposit', 'amount', 10000, 'later', null, null, null),
    (10, 2, 'brokerage', 'unknown', null, 'signing', null, null, null),
    (11, 3, 'rent', 'amount', 9500, 'monthly', null, null, true),
    (12, 3, 'maintenance', 'included', null, 'monthly', null, null, null),
    (13, 3, 'deposit', 'unknown', null, 'signing', null, null, null),
    (14, 7, 'rent', 'amount', 11000, 'monthly', null, null, true),
    (15, 7, 'deposit', 'amount', null, 'signing', 2, 'flat', null)
  ) as c(n, listing, type, state, amount_inr, due, multiplier_months, multiplier_basis, first_payment_at_signing)
  on conflict (id) do nothing;
end
$$;
