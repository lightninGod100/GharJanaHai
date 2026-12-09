create extension if not exists pg_cron;
create extension if not exists pg_net;

revoke all on net.http_request_queue, vault.decrypted_secrets from public,anon,authenticated;

alter table private.import_attachments
  add column cleanup_due_at timestamptz generated always as (least(expires_at, coalesce(deleted_at, 'infinity'::timestamptz))) stored,
  add column cleanup_next_at timestamptz not null default '-infinity',
  add column cleanup_lease uuid,
  add column cleanup_lease_until timestamptz,
  add column cleanup_removed_at timestamptz;
create index import_attachment_cleanup_pending_idx on private.import_attachments(cleanup_due_at)
  where cleanup_removed_at is null;

create table private.attachment_cleanup_runs (
  singleton boolean primary key default true check (singleton),
  last_success_at timestamptz
);
alter table private.attachment_cleanup_runs enable row level security;
insert into private.attachment_cleanup_runs default values;

-- User access is revoked as soon as the manifest is deleted or expired, without waiting for Storage.
create or replace function private.import_json(p private.imports)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',p.id,'input_kind',p.input_kind,'text',p.text,'review',p.review,
    'revision',p.revision,'status',p.status,'attachment_key',(
      select a.key from private.import_attachments a
      where a.key=p.attachment_key and a.draft_id=p.id and a.owner_id=p.owner_id
        and a.deleted_at is null and a.expires_at>now()
    ),'saved_lead_id',p.saved_lead_id)
$$;

create or replace function public.delete_attachment(p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := private.hunt_actor();
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  perform 1 from private.imports where owner_id=actor and attachment_key=p_key for update;
  update private.import_attachments set deleted_at=now()
    where owner_id=actor and key=p_key and deleted_at is null;
  if found then
    update private.imports set revision=revision+1,updated_at=now()
      where owner_id=actor and attachment_key=p_key;
    return true;
  end if;
  return exists (select 1 from private.import_attachments where owner_id=actor and key=p_key);
end
$$;

create function public.claim_attachment_cleanup(p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare batch jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception using errcode='22023',message='Cleanup batch must contain between 1 and 20 entries';
  end if;
  with due as (
    select a.key
    from private.import_attachments a
    where a.cleanup_due_at<=now() and a.cleanup_next_at<=now()
      and (a.cleanup_lease_until is null or a.cleanup_lease_until<=now())
      and (a.cleanup_removed_at is null or exists (
        select 1 from storage.objects o where o.bucket_id='hunt-source-private' and o.name=a.key
      ))
    order by a.cleanup_due_at,a.key
    limit p_limit for update of a skip locked
  ), claimed as (
    update private.import_attachments a
    set cleanup_lease=gen_random_uuid(),cleanup_lease_until=now()+interval '3 minutes'
    from due where due.key=a.key
    returning a.key,a.cleanup_lease,a.cleanup_due_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('key',key,'lease',cleanup_lease) order by cleanup_due_at,key),'[]'::jsonb)
  into batch from claimed;
  return batch;
end
$$;

create function public.finish_attachment_cleanup(p_key text,p_lease uuid,p_removed boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  entry private.import_attachments;
  confirmed boolean;
begin
  if p_lease is null then return false; end if;
  select * into entry from private.import_attachments where key=p_key and cleanup_lease=p_lease;
  if not found then return false; end if;

  -- Share the draft-then-manifest lock order used by reservation and logical deletion.
  perform 1 from private.imports where id=entry.draft_id and owner_id=entry.owner_id for update;
  select * into entry from private.import_attachments
    where key=p_key and cleanup_lease=p_lease and cleanup_lease_until>now() for update;
  if not found then return false; end if;

  -- Never mutate storage.objects. Metadata confirms absence after the worker calls the Storage API.
  confirmed := coalesce(p_removed,false) and not exists (
    select 1 from storage.objects o where o.bucket_id='hunt-source-private' and o.name=p_key
  );
  update private.import_attachments set cleanup_lease=null,cleanup_lease_until=null,
    cleanup_removed_at=case when confirmed then now() else null end,
    cleanup_next_at=case when confirmed then now() else now()+interval '10 seconds' end
    where key=p_key;
  if confirmed then
    update private.imports set attachment_key=null
      where id=entry.draft_id and owner_id=entry.owner_id and attachment_key=p_key;
  end if;
  return confirmed;
end
$$;

create function public.attachment_cleanup_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  with pending as (
    select a.cleanup_due_at,a.cleanup_next_at,a.cleanup_lease_until
    from private.import_attachments a
    where a.cleanup_due_at<=now()
      and (a.cleanup_removed_at is null or exists (
        select 1 from storage.objects o where o.bucket_id='hunt-source-private' and o.name=a.key
      ))
  )
  select jsonb_build_object(
    'last_success_at',(select last_success_at from private.attachment_cleanup_runs where singleton),
    'oldest_overdue_seconds',coalesce(floor(extract(epoch from now()-min(cleanup_due_at))),0),
    'overdue',count(*),
    'ready',count(*) filter(where cleanup_next_at<=now() and
      (cleanup_lease_until is null or cleanup_lease_until<=now()))
  ) from pending
$$;

-- Operators may call this privately after confirming the project resumed.
-- The credentials live only in Vault and Supabase Edge Secrets.
create function private.enqueue_import_cleanup()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  base_url text;
  invocation_secret text;
begin
  select decrypted_secret into base_url from vault.decrypted_secrets where name='gharjanahai_cleanup_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name='gharjanahai_cleanup_secret';
  if base_url is null or base_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co$'
     or invocation_secret is null or length(invocation_secret)<32 or length(invocation_secret)>128 then
    raise exception 'Configure the cleanup Vault URL and invocation secret';
  end if;
  return net.http_post(
    url := base_url||'/functions/v1/cleanup-imports',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-cleanup-secret',invocation_secret),
    timeout_milliseconds := 90000
  );
end
$$;

create function public.record_attachment_cleanup_run(p_success boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_success is true then
    update private.attachment_cleanup_runs set last_success_at=now() where singleton;
  end if;
  return public.attachment_cleanup_status();
end
$$;

revoke all on function private.enqueue_import_cleanup() from public,anon,authenticated,service_role;
revoke all on function public.claim_attachment_cleanup(integer),public.finish_attachment_cleanup(text,uuid,boolean),
  public.attachment_cleanup_status(),public.record_attachment_cleanup_run(boolean) from public,anon,authenticated,service_role;
grant execute on function public.claim_attachment_cleanup(integer),public.finish_attachment_cleanup(text,uuid,boolean),
  public.attachment_cleanup_status(),public.record_attachment_cleanup_run(boolean) to service_role;

select cron.schedule('gharjanahai-cleanup-imports','0 2 * * *','select private.enqueue_import_cleanup()');
