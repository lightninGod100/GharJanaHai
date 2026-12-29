create function public.delete_my_room(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;

  perform 1 from private.listings
  where id = p_listing and owner_id = actor and source_kind = 'tenant'
  for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Owned listing unavailable';
  end if;

  update private.contact_methods m set revoked_at = now()
  where m.owner_id = actor and m.revoked_at is null
    and exists (
      select 1 from private.contact_paths p
      where p.listing_id = p_listing and p.contact_method_id = m.id
    );

  -- Foreign keys cascade room records or clear optional links. The takedown
  -- trigger withdraws photo records while retaining their storage cleanup keys.
  delete from private.listings where id = p_listing;
  return jsonb_build_object('deleted', true, 'id', p_listing);
end
$$;

create function public.delete_import_draft(p_draft uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;

  perform 1 from private.imports
  where id = p_draft and owner_id = actor and saved_lead_id is null
  for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'Owned import draft unavailable';
  end if;

  -- Retain the manifest so the attachment cleanup worker can remove the files.
  update private.import_attachments set deleted_at = now()
  where draft_id = p_draft and owner_id = actor and deleted_at is null;

  delete from private.imports where id = p_draft;
  return jsonb_build_object('deleted', true, 'id', p_draft);
end
$$;

revoke all on function public.delete_my_room(uuid), public.delete_import_draft(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_my_room(uuid), public.delete_import_draft(uuid) to authenticated;
