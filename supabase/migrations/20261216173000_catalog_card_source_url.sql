create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'source_url', entry.source_url,
  'cost_complete', private.catalog_cost_complete(entry),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at,
    'charges', case when entry.kind = 'vacancy' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', c.type, 'amount_inr', c.amount_inr, 'state', c.state, 'due', c.due,
        'multiplier_months', c.multiplier_months, 'multiplier_basis', c.multiplier_basis,
        'first_payment_at_signing', c.first_payment_at_signing
      ) order by c.type, c.due, c.id)
      from private.listing_charges as c where c.listing_id = entry.id
    ), '[]') else '[]'::jsonb end,
    'thumbnail_key', case when entry.kind = 'vacancy' then (
      select p.thumbnail_key from private.room_photos p where p.listing_id = entry.id and p.state = 'attached' and p.moderation_status = 'approved'
    ) end
)
$$;
