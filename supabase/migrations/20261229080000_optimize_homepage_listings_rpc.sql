create or replace function public.homepage_listings(p_city text, p_extent jsonb, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode = '22023', message = 'Invalid homepage listing limit';
  end if;

  -- Keep p_extent for RPC compatibility. Homepage selection is city-scoped.
  return (
    with limited as (
      select entry, l.homepage_featured_at is not null as featured, l.homepage_featured_at,
        exists (
          select 1 from private.room_photos p
          where p.listing_id = l.id and p.state = 'attached' and p.moderation_status = 'approved'
        ) as has_photo,
        entry.sort_at, entry.id
      from private.listings l
      join private.catalog_entries entry on entry.kind = 'vacancy' and entry.id = l.id
      join private.localities locality on locality.id = entry.locality_id
      join private.cities city on city.id = locality.city_id
      where city.slug = p_city and city.public_enabled
        and l.state = 'published' and not l.is_test and not entry.is_demo
        and entry.rent_inr is not null
        and coalesce(entry.source_url, '') !~* 'nobroker\.in|magicbricks\.com'
      order by featured desc, l.homepage_featured_at desc nulls last, has_photo desc,
        entry.sort_at desc, entry.id desc
      limit p_limit
    )
    select coalesce(jsonb_agg(private.catalog_card(selected.entry) order by selected.ord), '[]'::jsonb)
    from (
      select entry, row_number() over (
        order by featured desc, homepage_featured_at desc nulls last, has_photo desc, sort_at desc, id desc
      ) as ord
      from limited
    ) selected
  );
end
$$;

revoke all on function public.homepage_listings(text, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.homepage_listings(text, jsonb, integer) to anon, authenticated;
