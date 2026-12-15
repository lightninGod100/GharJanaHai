-- Verify the actual grants, not only the PostgREST schema allowlist.
begin;
do $$
declare
  api_role text;
  relation text;
begin
  foreach api_role in array array['anon','authenticated','service_role'] loop
    foreach relation in array array['private.search_buddies','private.buddy_connections'] loop
      if has_any_column_privilege(api_role, relation, 'select,insert,update,references')
        or has_table_privilege(api_role, relation, 'delete,truncate,trigger')
        or not (select relrowsecurity from pg_class where oid=relation::regclass)
      then raise exception 'Buddy table access for % on %', api_role, relation; end if;
    end loop;
  end loop;
  if has_column_privilege('gjh_catalog_reader','private.listing_charges','evidence','select')
    or has_column_privilege('gjh_catalog_reader','private.room_photos','detail_key','select')
    or has_any_column_privilege('gjh_catalog_reader','private.room_photos','insert,update')
    or has_table_privilege('gjh_catalog_reader','private.room_photos','delete')
  then raise exception 'Catalog reader has excessive grants'; end if;
  if (select count(*) from private.search_buddies where is_demo and city_slug='pune'
      and owner_id is null and contact_handle is null and contact_channel is null) < 3
  then raise exception 'Missing contact-free demo cards'; end if;
end
$$;
rollback;
