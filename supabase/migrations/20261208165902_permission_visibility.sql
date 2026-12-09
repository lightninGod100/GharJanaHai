-- Keep only verified live permission paths in the public vacancy projection.
-- The catalog reader can check eligibility without receiving private evidence or handles.
create function private.permission_path_verified(p_path uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.contact_paths p
   where p.id=p_path and p.kind='poster_permission' and p.verified_by is not null
   and p.poster_channel is not null and length(p.permission_evidence)>0
   and length(btrim(coalesce(p.poster_contact,'')))>0)
$$;
revoke all on function private.permission_path_verified(uuid) from public,anon,authenticated,service_role;
grant execute on function private.permission_path_verified(uuid) to gjh_catalog_reader,gjh_geo_reader;

create or replace view private.visible_vacancies as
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
    and (cp.kind <> 'poster_permission' or l.is_demo or private.permission_path_verified(cp.id))
  order by (cp.kind = 'tenant_request') desc, cp.verified_at desc, cp.id
  limit 1
) as path on true
left join private.listing_charges as rent on rent.listing_id = l.id and rent.type = 'rent'
where city.slug = 'pune' and city.public_enabled and l.state = 'published' and l.expires_at > now();
