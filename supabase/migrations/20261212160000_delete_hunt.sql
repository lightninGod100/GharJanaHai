grant delete on private.hunt_items to gjh_hunt_writer;
create policy hunt_owner_delete on private.hunt_items for delete to gjh_hunt_writer
  using (owner_id = (select private.hunt_actor()));

grant create on schema public to gjh_hunt_writer;
create function public.delete_hunt(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
begin
  if actor is null then raise exception using errcode = '42501', message = 'Sign in required'; end if;
  if p_id is null then raise exception using errcode = '22023', message = 'Invalid lead id'; end if;
  delete from private.hunt_items where id = p_id and owner_id = actor;
  return found;
end
$$;

alter function public.delete_hunt(uuid) owner to gjh_hunt_writer;
revoke create on schema public from gjh_hunt_writer;
revoke all on function public.delete_hunt(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_hunt(uuid) to authenticated;
