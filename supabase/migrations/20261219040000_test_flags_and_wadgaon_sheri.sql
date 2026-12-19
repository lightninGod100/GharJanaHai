alter table private.user_profiles
  add column if not exists is_test boolean not null default false;

alter table private.listings
  add column if not exists is_test boolean not null default false;

create index if not exists listings_is_test_idx
  on private.listings (is_test) where is_test;

create or replace function private.current_user_is_test()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.user_profiles up
    where up.user_id = auth.uid()
      and up.is_test
  );
$$;

grant execute on function private.current_user_is_test() to public;

create or replace view private.visible_vacancies as
 select l.id,
    l.property_id,
    l.locality_id,
    l.owner_id,
    l.title,
    l.category,
    l.source_kind,
    l.point,
    l."precision",
    l.rent_basis,
    l.bhk,
    l.pg_sharing,
    l.gender,
    l.furnishing,
    l.available_on,
    l.diet,
    l.no_smoking,
    l.no_alcohol,
    l.attached_washroom,
    l.vibe,
    l.is_broker,
    l.is_demo,
    l.state,
    l.posted_at,
    l.bumped_at,
    l.last_confirmed_at,
    l.first_seen_at,
    l.expires_at,
    locality.name as locality,
    coalesce(greatest(l.last_confirmed_at, l.bumped_at), l.posted_at, l.first_seen_at) as sort_at,
    path.kind as contact_kind,
    path.source_url,
    path.source_access,
        case rent.state
            when 'zero'::private.charge_state then 0
            when 'amount'::private.charge_state then rent.amount_inr
            else null::integer
        end as rent_inr
   from private.listings l
     join private.localities locality on locality.id = l.locality_id
     join private.cities city on city.id = locality.city_id
     join lateral ( select cp.kind,
            cp.source_url,
            cp.source_access
           from private.contact_paths cp
             left join private.contact_methods cm on cm.id = cp.contact_method_id
          where cp.listing_id = l.id and cp.verified_at <= now() and cp.revoked_at is null and (cp.kind <> 'tenant_request'::private.contact_kind or cm.owner_id = l.owner_id and cm.revoked_at is null) and (cp.kind <> 'poster_permission'::private.contact_kind or l.is_demo or private.permission_path_verified(cp.id))
          order by (cp.kind = 'tenant_request'::private.contact_kind) desc, cp.verified_at desc, cp.id
         limit 1) path on true
     left join private.listing_charges rent on rent.listing_id = l.id and rent.type = 'rent'::private.charge_type
  where city.slug = 'pune'::text
    and city.public_enabled
    and l.state = 'published'::text
    and l.expires_at > now()
    and (not l.is_test or private.current_user_is_test());

-- Mark owner dev/test account and synthetic test accounts as test users.
update private.user_profiles
set is_test = true
where email = 'everythingtogain15@gmail.com'
   or email like '%@example.invalid';

-- Seed one Wadgaon Sheri test listing (visible only to is_test = true users).
do $$
declare
  v_loc uuid;
  v_owner uuid;
  v_listing uuid := '99999999-0000-4000-8000-000000000001';
begin
  select l.id into v_loc
  from private.localities l
  join private.cities c on c.id = l.city_id
  where c.slug = 'pune' and l.name = 'Wadgaon Sheri'
  limit 1;

  select user_id into v_owner
  from private.user_profiles
  where email = 'everythingtogain15@gmail.com'
  limit 1;

  if v_loc is not null and not exists (select 1 from private.listings where id = v_listing) then
    insert into private.listings (
      id, locality_id, owner_id, title, category, source_kind, point, precision,
      rent_basis, bhk, gender, furnishing, diet, no_smoking, no_alcohol,
      attached_washroom, vibe, is_broker, is_demo, is_test, state,
      posted_at, bumped_at, last_confirmed_at, first_seen_at, expires_at
    ) values (
      v_listing, v_loc, v_owner,
      '[Test] 2 BHK flat for rent in Wadgaon Sheri',
      'flat', 'curated',
      extensions.st_setsrid(extensions.st_makepoint(73.9259, 18.5535), 4326),
      'exact_society', 'flat', 2, 'any', 'semi_furnished', 'no_restriction',
      true, false, true, 'balanced', false, false, true, 'published',
      now(), now(), now(), now(), now() + interval '30 days'
    );

    insert into private.listing_charges (listing_id, type, state, amount_inr, due)
    values
      (v_listing, 'rent', 'amount', 24000, 'monthly'),
      (v_listing, 'maintenance', 'amount', 2000, 'monthly'),
      (v_listing, 'deposit', 'amount', 50000, 'signing'),
      (v_listing, 'brokerage', 'zero', null, null);

    insert into private.contact_paths (listing_id, kind, source_url, source_access, verified_at)
    values (
      v_listing, 'source_url',
      'https://nextflat.in/listing/test-wadgaon-sheri-01',
      'Test listing (visible only to test users)',
      now()
    );
  end if;
end $$;
