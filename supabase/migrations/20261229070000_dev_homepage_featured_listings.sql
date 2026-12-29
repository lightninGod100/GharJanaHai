alter table private.listings add column if not exists homepage_featured_at timestamptz;

create index if not exists listings_homepage_featured_idx
  on private.listings (homepage_featured_at desc, id desc)
  where homepage_featured_at is not null and state = 'published';

create function public.dev_set_homepage_featured(p_listing uuid, p_featured boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  featured_at timestamptz;
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  update private.listings
  set homepage_featured_at = case when p_featured then now() else null end
  where id = p_listing
  returning homepage_featured_at into featured_at;
  if not found then
    raise exception using errcode = 'PT404', message = 'Listing not found';
  end if;
  return jsonb_build_object('id', p_listing, 'homepage_featured_at', featured_at);
end
$$;

revoke all on function public.dev_set_homepage_featured(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.dev_set_homepage_featured(uuid, boolean) to authenticated;

-- Discover and listing_detail share this projection.
create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'source_url', entry.source_url,
  'homepage_featured_at', case when entry.kind = 'vacancy' then (
    select l.homepage_featured_at from private.listings l where l.id = entry.id
  ) end,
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
      order by p.position limit 1
    ) end
)
$$;

create function public.homepage_listings(p_city text, p_extent jsonb, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  featured jsonb;
  featured_ids text[];
  candidates jsonb := '[]'::jsonb;
  fallback jsonb;
  page jsonb;
  page_cursor jsonb;
  page_number integer := 0;
  discover_query jsonb := jsonb_build_object('extent', p_extent, 'include_pins', false, 'page_size', 24);
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Invalid homepage listing limit';
  end if;

  select coalesce(jsonb_agg(private.catalog_card(selected.entry)
           order by selected.homepage_featured_at desc, selected.id desc), '[]'::jsonb),
         coalesce(array_agg(selected.id::text), '{}'::text[])
  into featured, featured_ids
  from (
    select entry, l.id, l.homepage_featured_at
    from private.listings l
    join private.catalog_entries entry on entry.kind = 'vacancy' and entry.id = l.id
    join private.localities locality on locality.id = entry.locality_id
    join private.cities city on city.id = locality.city_id
    where city.slug = p_city and city.public_enabled
      and l.state = 'published' and l.homepage_featured_at is not null
      and not l.is_test and not entry.is_demo and entry.rent_inr is not null
      and coalesce(entry.source_url, '') !~* 'nobroker\.in|magicbricks\.com'
    order by l.homepage_featured_at desc, l.id desc
    limit p_limit
  ) selected;

  if jsonb_array_length(featured) = p_limit then
    return featured;
  end if;

  -- Keep the original catalog page window and its photo-first stable order.
  loop
    page := public.discover(discover_query || jsonb_build_object('cursor', page_cursor));
    candidates := candidates || coalesce((
      select jsonb_agg(card order by ordinal)
      from jsonb_array_elements(page->'cards') with ordinality as items(card, ordinal)
      where card->>'kind' = 'vacancy' and card->>'is_demo' = 'false'
        and card->>'rent_inr' is not null
        and coalesce(card->>'source_url', '') !~* 'nobroker\.in|magicbricks\.com'
    ), '[]'::jsonb);
    page_number := page_number + 1;
    page_cursor := nullif(page->'next_cursor', 'null'::jsonb);
    exit when page_cursor is null or jsonb_array_length(candidates) >= p_limit or page_number >= 13;
  end loop;

  select coalesce(jsonb_agg(card order by has_photo desc, ordinal), '[]'::jsonb) into fallback
  from (
    select card, ordinal, coalesce(card->>'thumbnail_key', '') <> '' as has_photo
    from jsonb_array_elements(candidates) with ordinality as items(card, ordinal)
    where not (card->>'id' = any(featured_ids))
    order by has_photo desc, ordinal
    limit (p_limit - jsonb_array_length(featured))
  ) remaining;

  return featured || fallback;
end
$$;

revoke all on function public.homepage_listings(text, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.homepage_listings(text, jsonb, integer) to anon, authenticated;
