create function private.kolkata_day(p_time timestamptz)
returns date language sql immutable set search_path = '' as $$
  select (p_time at time zone 'Asia/Kolkata')::date
$$;

create function public.reserve_extract(p_owner uuid,p_draft uuid,p_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.imports;
  attempt private.import_attempts;
  lease uuid := gen_random_uuid();
begin
  select * into item from private.imports where id=p_draft and owner_id=p_owner for update;
  if not found or item.saved_lead_id is not null then return jsonb_build_object('state','not_found'); end if;
  update private.import_attempts set state=case when state='reserved' then 'ready' else 'ambiguous' end
  where draft_id=p_draft and state in ('reserved','dispatching') and lease_until<=now();

  select * into attempt from private.import_attempts where draft_id=p_draft and idempotency_key=p_key;
  if found and attempt.state <> 'ready' then
    return jsonb_build_object('state',attempt.state,'result',attempt.result);
  end if;
  if exists(select 1 from private.import_attempts where draft_id=p_draft and state in ('reserved','dispatching')) then
    return jsonb_build_object('state','busy');
  end if;

  insert into private.import_attempts(draft_id,idempotency_key,revision,state,lease_token,lease_until)
  values(p_draft,p_key,item.revision,'reserved',lease,now()+interval '45 seconds')
  on conflict(draft_id,idempotency_key) do update
    set revision=excluded.revision,state=excluded.state,lease_token=excluded.lease_token,lease_until=excluded.lease_until;

  update private.imports set status='reserved' where id=p_draft;
  return jsonb_build_object('state','acquired','lease',lease,'revision',item.revision,
    'input_kind',item.input_kind,'text',item.text,'attachment_key',item.attachment_key);
end
$$;

-- p_at is injectable only through this private operator function to verify Kolkata clock boundaries.
create function private.dispatch_extract_at(p_owner uuid,p_draft uuid,p_key uuid,p_lease uuid,p_at timestamptz)
returns text language plpgsql set search_path = '' as $$
declare
  item private.imports;
  attempt private.import_attempts;
  quota_date date := private.kolkata_day(p_at);
  project_subject constant uuid := '00000000-0000-0000-0000-000000000000';
  limits private.ai_settings;
  project_count integer;
  user_count integer;
begin
  select * into item from private.imports where id=p_draft and owner_id=p_owner for update;
  if not found then return 'not_found'; end if;
  select * into attempt from private.import_attempts
  where draft_id=p_draft and idempotency_key=p_key and lease_token=p_lease for update;
  if not found or attempt.state <> 'reserved' or attempt.lease_until<=p_at then return 'busy'; end if;
  if item.revision <> attempt.revision or item.saved_lead_id is not null then
    update private.import_attempts set state='preflight_failed' where draft_id=p_draft and idempotency_key=p_key;
    return 'preflight_failed';
  end if;

  select * into strict limits from private.ai_settings where singleton;
  insert into private.usage_daily(scope,subject,day) values('ai_project',project_subject,quota_date)
    on conflict do nothing;
  select used into strict project_count from private.usage_daily
    where scope='ai_project' and subject=project_subject and day=quota_date for update;
  insert into private.usage_daily(scope,subject,day) values('ai_user',p_owner,quota_date)
    on conflict do nothing;
  select used into strict user_count from private.usage_daily
    where scope='ai_user' and subject=p_owner and day=quota_date for update;

  if project_count>=limits.project_limit or user_count>=limits.user_limit then
    update private.import_attempts set state='capped' where draft_id=p_draft and idempotency_key=p_key;
    update private.imports set status='capped' where id=p_draft;
    return 'capped';
  end if;

  update private.usage_daily set used=used+1 where scope='ai_project' and subject=project_subject and day=quota_date;
  update private.usage_daily set used=used+1 where scope='ai_user' and subject=p_owner and day=quota_date;
  update private.import_attempts set state='dispatching',quota_day=quota_date,lease_until=p_at+interval '90 seconds'
    where draft_id=p_draft and idempotency_key=p_key;
  update private.imports set status='dispatching' where id=p_draft;
  return 'dispatching';
end
$$;

create function public.dispatch_extract(p_owner uuid,p_draft uuid,p_key uuid,p_lease uuid)
returns text language sql security definer set search_path = '' as $$
  select private.dispatch_extract_at(p_owner,p_draft,p_key,p_lease,now())
$$;

create function public.settle_extract(p_owner uuid,p_draft uuid,p_key uuid,p_lease uuid,
 p_state text,p_result jsonb default null,p_usage jsonb default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  item private.imports;
  attempt private.import_attempts;
begin
  if coalesce(p_state,'') not in ('completed','confirmed_failure','ambiguous','preflight_failed','unusable')
    or length(coalesce(p_result::text,''))>48000
    or (p_state='completed' and jsonb_typeof(p_result) is distinct from 'object')
  then raise exception using errcode='22023',message='Invalid attempt result'; end if;
  select * into item from private.imports where id=p_draft and owner_id=p_owner for update;
  if not found then return 'not_found'; end if;
  select * into attempt from private.import_attempts where draft_id=p_draft and idempotency_key=p_key
    and lease_token=p_lease for update;
  if not found then return 'busy'; end if;
  if attempt.state not in ('reserved','dispatching') then return attempt.state; end if;
  if (attempt.state='reserved') is distinct from (p_state='preflight_failed') then return 'busy'; end if;

  if p_state='confirmed_failure' then
    update private.usage_daily set used=used-1 where scope='ai_project'
      and subject='00000000-0000-0000-0000-000000000000' and day=attempt.quota_day;
    update private.usage_daily set used=used-1 where scope='ai_user' and subject=p_owner and day=attempt.quota_day;
  end if;
  update private.import_attempts set state=p_state,result=p_result,provider_usage=p_usage
    where draft_id=p_draft and idempotency_key=p_key;

  if item.revision=attempt.revision and item.saved_lead_id is null then
    update private.imports set status=p_state,review=case when p_state='completed' then review || p_result else review end,
      updated_at=now() where id=p_draft;
  end if;
  return p_state;
end
$$;

revoke all on function private.kolkata_day(timestamptz),private.dispatch_extract_at(uuid,uuid,uuid,uuid,timestamptz)
 from public,anon,authenticated,service_role;
revoke all on function public.reserve_extract(uuid,uuid,uuid),public.dispatch_extract(uuid,uuid,uuid,uuid),
 public.settle_extract(uuid,uuid,uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.reserve_extract(uuid,uuid,uuid),public.dispatch_extract(uuid,uuid,uuid,uuid),
 public.settle_extract(uuid,uuid,uuid,uuid,text,jsonb,jsonb) to service_role;
