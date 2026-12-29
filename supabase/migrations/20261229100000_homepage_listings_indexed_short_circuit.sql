create index if not exists listings_published_sort_at_idx
  on private.listings ((coalesce(greatest(last_confirmed_at, bumped_at), posted_at, first_seen_at)) desc, id desc)
  where state = 'published' and not is_test and not is_demo;

-- contact_paths_live_idx already covers contact paths with a verified, unrevoked path.
create index if not exists listing_charges_listing_type_idx
  on private.listing_charges (listing_id, type);

create or replace function public.homepage_listings(p_city text, p_extent jsonb, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_city_id uuid;
  v_featured jsonb;
  v_with_photos jsonb;
  v_without_photos jsonb;
  v_remaining integer;
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Invalid homepage listing limit';
  end if;

  select city.id into v_city_id
  from private.cities city
  where city.slug = p_city and city.public_enabled;

  if not found then
    return '[]'::jsonb;
  end if;

  -- Keep p_extent for RPC compatibility. Homepage selection is city-scoped.
  -- The lateral limit keeps each eligibility check tied to the ordered listing scan.
  select coalesce(jsonb_agg(
    private.catalog_card(row(
      'vacancy', selected.id, selected.title, selected.category, selected.point,
      selected.precision, selected.locality, selected.rent_inr, selected.rent_basis,
      selected.is_demo, selected.is_broker, selected.bhk, selected.pg_sharing,
      selected.gender, selected.furnishing, selected.available_on, selected.diet,
      selected.no_smoking, selected.no_alcohol, selected.attached_washroom, selected.vibe,
      selected.sort_at, selected.contact_kind, selected.source_url, selected.source_access,
      selected.posted_at, selected.bumped_at, selected.last_confirmed_at, selected.locality_id
    )::private.catalog_entries)
    order by selected.homepage_featured_at desc, selected.id desc
  ), '[]'::jsonb) into v_featured
  from (
    select l.id, l.title, l.category, l.point, l.precision, eligible.locality, eligible.rent_inr,
      l.rent_basis, l.is_demo, l.is_broker, l.bhk, l.pg_sharing, l.gender, l.furnishing,
      l.available_on, l.diet, l.no_smoking, l.no_alcohol, l.attached_washroom, l.vibe,
      coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
      eligible.contact_kind, eligible.source_url, eligible.source_access,
      l.posted_at, l.bumped_at, l.last_confirmed_at, l.locality_id,
      l.homepage_featured_at
    from private.listings l
    join lateral (
      select locality.name as locality,
        case rent.state when 'zero' then 0 else rent.amount_inr end as rent_inr,
        path.kind as contact_kind, path.source_url, path.source_access
      from private.localities locality
      join private.listing_charges rent on rent.listing_id = l.id and rent.type = 'rent'::private.charge_type
      join lateral (
        select cp.kind, cp.source_url, cp.source_access
        from private.contact_paths cp
        left join private.contact_methods cm on cm.id = cp.contact_method_id
        where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null
          and (cp.kind <> 'tenant_request' or (cm.owner_id = l.owner_id and cm.revoked_at is null))
          and (cp.kind <> 'poster_permission' or private.permission_path_verified(cp.id))
        order by (cp.kind = 'tenant_request') desc, cp.verified_at desc, cp.id
        limit 1
      ) path on true
      where locality.id = l.locality_id and locality.city_id = v_city_id
        and rent.state in ('zero', 'amount')
        and coalesce(path.source_url, '') !~* 'nobroker\.in|magicbricks\.com'
      limit 1
    ) eligible on true
    where l.state = 'published' and l.expires_at > now() and not l.is_test and not l.is_demo
      and l.homepage_featured_at is not null
    order by l.homepage_featured_at desc, l.id desc
    limit p_limit
  ) selected;

  v_remaining := p_limit - jsonb_array_length(v_featured);
  if v_remaining = 0 then
    return v_featured;
  end if;

  select coalesce(jsonb_agg(
    private.catalog_card(row(
      'vacancy', selected.id, selected.title, selected.category, selected.point,
      selected.precision, selected.locality, selected.rent_inr, selected.rent_basis,
      selected.is_demo, selected.is_broker, selected.bhk, selected.pg_sharing,
      selected.gender, selected.furnishing, selected.available_on, selected.diet,
      selected.no_smoking, selected.no_alcohol, selected.attached_washroom, selected.vibe,
      selected.sort_at, selected.contact_kind, selected.source_url, selected.source_access,
      selected.posted_at, selected.bumped_at, selected.last_confirmed_at, selected.locality_id
    )::private.catalog_entries)
    order by selected.sort_at desc, selected.id desc
  ), '[]'::jsonb) into v_with_photos
  from (
    select l.id, l.title, l.category, l.point, l.precision, eligible.locality, eligible.rent_inr,
      l.rent_basis, l.is_demo, l.is_broker, l.bhk, l.pg_sharing, l.gender, l.furnishing,
      l.available_on, l.diet, l.no_smoking, l.no_alcohol, l.attached_washroom, l.vibe,
      coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
      eligible.contact_kind, eligible.source_url, eligible.source_access,
      l.posted_at, l.bumped_at, l.last_confirmed_at, l.locality_id
    from private.listings l
    join lateral (
      select locality.name as locality,
        case rent.state when 'zero' then 0 else rent.amount_inr end as rent_inr,
        path.kind as contact_kind, path.source_url, path.source_access
      from private.localities locality
      join private.listing_charges rent on rent.listing_id = l.id and rent.type = 'rent'::private.charge_type
      join lateral (
        select cp.kind, cp.source_url, cp.source_access
        from private.contact_paths cp
        left join private.contact_methods cm on cm.id = cp.contact_method_id
        where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null
          and (cp.kind <> 'tenant_request' or (cm.owner_id = l.owner_id and cm.revoked_at is null))
          and (cp.kind <> 'poster_permission' or private.permission_path_verified(cp.id))
        order by (cp.kind = 'tenant_request') desc, cp.verified_at desc, cp.id
        limit 1
      ) path on true
      where locality.id = l.locality_id and locality.city_id = v_city_id
        and rent.state in ('zero', 'amount')
        and coalesce(path.source_url, '') !~* 'nobroker\.in|magicbricks\.com'
        and exists (
          select 1 from private.room_photos p
          where p.listing_id = l.id and p.state = 'attached' and p.moderation_status = 'approved'
        )
      limit 1
    ) eligible on true
    where l.state = 'published' and l.expires_at > now() and not l.is_test and not l.is_demo
      and l.homepage_featured_at is null
    order by sort_at desc, l.id desc
    limit v_remaining
  ) selected;

  v_remaining := v_remaining - jsonb_array_length(v_with_photos);
  if v_remaining = 0 then
    return v_featured || v_with_photos;
  end if;

  select coalesce(jsonb_agg(
    private.catalog_card(row(
      'vacancy', selected.id, selected.title, selected.category, selected.point,
      selected.precision, selected.locality, selected.rent_inr, selected.rent_basis,
      selected.is_demo, selected.is_broker, selected.bhk, selected.pg_sharing,
      selected.gender, selected.furnishing, selected.available_on, selected.diet,
      selected.no_smoking, selected.no_alcohol, selected.attached_washroom, selected.vibe,
      selected.sort_at, selected.contact_kind, selected.source_url, selected.source_access,
      selected.posted_at, selected.bumped_at, selected.last_confirmed_at, selected.locality_id
    )::private.catalog_entries)
    order by selected.sort_at desc, selected.id desc
  ), '[]'::jsonb) into v_without_photos
  from (
    select l.id, l.title, l.category, l.point, l.precision, eligible.locality, eligible.rent_inr,
      l.rent_basis, l.is_demo, l.is_broker, l.bhk, l.pg_sharing, l.gender, l.furnishing,
      l.available_on, l.diet, l.no_smoking, l.no_alcohol, l.attached_washroom, l.vibe,
      coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
      eligible.contact_kind, eligible.source_url, eligible.source_access,
      l.posted_at, l.bumped_at, l.last_confirmed_at, l.locality_id
    from private.listings l
    join lateral (
      select locality.name as locality,
        case rent.state when 'zero' then 0 else rent.amount_inr end as rent_inr,
        path.kind as contact_kind, path.source_url, path.source_access
      from private.localities locality
      join private.listing_charges rent on rent.listing_id = l.id and rent.type = 'rent'::private.charge_type
      join lateral (
        select cp.kind, cp.source_url, cp.source_access
        from private.contact_paths cp
        left join private.contact_methods cm on cm.id = cp.contact_method_id
        where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null
          and (cp.kind <> 'tenant_request' or (cm.owner_id = l.owner_id and cm.revoked_at is null))
          and (cp.kind <> 'poster_permission' or private.permission_path_verified(cp.id))
        order by (cp.kind = 'tenant_request') desc, cp.verified_at desc, cp.id
        limit 1
      ) path on true
      where locality.id = l.locality_id and locality.city_id = v_city_id
        and rent.state in ('zero', 'amount')
        and coalesce(path.source_url, '') !~* 'nobroker\.in|magicbricks\.com'
        and not exists (
          select 1 from private.room_photos p
          where p.listing_id = l.id and p.state = 'attached' and p.moderation_status = 'approved'
        )
      limit 1
    ) eligible on true
    where l.state = 'published' and l.expires_at > now() and not l.is_test and not l.is_demo
      and l.homepage_featured_at is null
    order by sort_at desc, l.id desc
    limit v_remaining
  ) selected;

  return v_featured || v_with_photos || v_without_photos;
end
$$;

revoke all on function public.homepage_listings(text, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.homepage_listings(text, jsonb, integer) to anon, authenticated;
