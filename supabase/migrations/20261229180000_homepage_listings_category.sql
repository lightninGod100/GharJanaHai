-- Keep the original (text, jsonb, integer) RPC and its featured/photo ordering intact.
create index if not exists listings_published_category_sort_idx
  on private.listings (category, (coalesce(greatest(last_confirmed_at, bumped_at), posted_at, first_seen_at)) desc, id desc)
  where state = 'published' and not is_test and not is_demo;

create or replace function public.homepage_listings(
  p_city text, p_limit integer default 12, p_category text default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_city_id uuid;
  v_rooms jsonb;
begin
  if p_category is null then
    return public.homepage_listings(p_city, null::jsonb, p_limit);
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_category not in ('room','flat','pg') then
    raise exception using errcode = '22023', message = 'Invalid homepage listing filter';
  end if;

  select id into v_city_id from private.cities where slug = p_city and public_enabled;
  if not found then return '[]'::jsonb; end if;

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
  ), '[]'::jsonb) into v_rooms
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
      limit 1
    ) eligible on true
    where l.state = 'published' and l.expires_at > now() and not l.is_test and not l.is_demo
      and l.category = p_category::private.catalog_category
    order by sort_at desc, l.id desc
    limit p_limit
  ) selected;

  return v_rooms;
end
$$;

revoke all on function public.homepage_listings(text, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.homepage_listings(text, integer, text) to anon, authenticated;
notify pgrst, 'reload schema';
