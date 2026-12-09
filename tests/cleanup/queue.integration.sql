-- Verified hosted Dev only. Synthetic manifest fixtures are rolled back.
begin;
insert into private.import_attachments(key, owner_id, draft_id, mime, expires_at)
values ('0c600000-0000-4000-8000-000000000001/0c600000-0000-4000-8000-000000000002/0c600000-0000-4000-8000-000000000003.jpg',
  '0c600000-0000-4000-8000-000000000001','0c600000-0000-4000-8000-000000000002','image/jpeg', '1900-01-01');
do $$
declare
  target constant text := '0c600000-0000-4000-8000-000000000001/0c600000-0000-4000-8000-000000000002/0c600000-0000-4000-8000-000000000003.jpg';
  first_lease uuid;
  recovery_lease uuid;
begin
  if has_function_privilege('authenticated', 'public.claim_attachment_cleanup(integer)', 'EXECUTE')
    or has_function_privilege('anon', 'public.finish_attachment_cleanup(text,uuid,boolean)', 'EXECUTE') then
    raise exception 'Queue execution must be restricted to service role';
  end if;
  if not exists (select 1 from cron.job where jobname='gharjanahai-cleanup-imports' and schedule='0 2 * * *' and active) then
    raise exception 'Missing daily UTC schedule';
  end if;
  select (row->>'lease')::uuid into first_lease from jsonb_array_elements(public.claim_attachment_cleanup(1)) row where row->>'key'=target;
  if first_lease is null then raise exception 'An overdue first-run reservation should be claimed'; end if;
  if exists (select 1 from jsonb_array_elements(public.claim_attachment_cleanup(1)) row where row->>'key'=target) then
    raise exception 'An in-flight lease must block overlapping claims';
  end if;
  if public.finish_attachment_cleanup(target,first_lease,false) then raise exception 'Ambiguous deletion is not success'; end if;
  if exists (select 1 from jsonb_array_elements(public.claim_attachment_cleanup(1)) row where row->>'key'=target) then
    raise exception 'Retry must defer to avoid immediate repeated calls';
  end if;
  update private.import_attachments set cleanup_next_at=now()-interval '1 second' where key=target;
  select (row->>'lease')::uuid into recovery_lease from jsonb_array_elements(public.claim_attachment_cleanup(1)) row where row->>'key'=target;
  if recovery_lease is null or recovery_lease=first_lease then raise exception 'Overdue deferred work needs a fresh claim'; end if;
  if public.finish_attachment_cleanup(target,first_lease,true) then raise exception 'A stale worker cannot settle a new lease'; end if;
  update private.import_attachments set cleanup_lease_until=now()-interval '1 second' where key=target;
  select (row->>'lease')::uuid into recovery_lease from jsonb_array_elements(public.claim_attachment_cleanup(1)) row where row->>'key'=target;
  if recovery_lease is null then raise exception 'Abandoned leases need recovery'; end if;
  if not public.finish_attachment_cleanup(target,recovery_lease,true) then raise exception 'Confirmed absence should settle and retain the tombstone'; end if;
  if not exists (select 1 from private.import_attachments where key=target and cleanup_removed_at is not null) then
    raise exception 'The removal tombstone must survive';
  end if;
end
$$;
rollback;
