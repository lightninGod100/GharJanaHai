-- Operator acceptance for S4-03. The transaction rolls back all per-run users, draft rows, and counters.
begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  da uuid := gen_random_uuid();
  da2 uuid := gen_random_uuid();
  db uuid := gen_random_uuid();
  dc uuid := gen_random_uuid();
  ka uuid := gen_random_uuid();
  ka2 uuid := gen_random_uuid();
  kb uuid := gen_random_uuid();
  kc uuid := gen_random_uuid();
  lease_a uuid;
  lease_a2 uuid;
  lease_b uuid;
  lease_c uuid;
  first_lease uuid;
  before_midnight timestamptz := '2099-06-14 23:59:59+05:30';
  after_midnight timestamptz := '2099-06-15 00:00:02+05:30';
  global_subject constant uuid := '00000000-0000-0000-0000-000000000000';
  result text;
  doomed text;
begin
  insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  select id,'authenticated','authenticated','s4-quota-'||id||'@example.invalid','{}','{}',now(),now()
  from (values(a),(b),(c)) u(id);

  insert into private.imports(id,owner_id,create_key,input_kind,text)
  values (da,a,gen_random_uuid(),'paste','Synthetic hunter source'),
    (da2,a,gen_random_uuid(),'board','Synthetic second workflow'),
    (db,b,gen_random_uuid(),'paste','Synthetic second owner'),
    (dc,c,gen_random_uuid(),'screenshot','Synthetic third owner');
  update private.ai_settings set user_limit=1,project_limit=2 where singleton;
  if private.kolkata_day(before_midnight) is distinct from date '2099-06-14'
    or private.kolkata_day(after_midnight) is distinct from date '2099-06-15'
  then raise exception 'Kolkata calendar boundaries are incorrect'; end if;

  first_lease := (public.reserve_extract(a,da,ka)->>'lease')::uuid;
  if first_lease is null or public.reserve_extract(a,da,gen_random_uuid())->>'state' is distinct from 'busy'
    then raise exception 'An active reservation did not block a second attempt'; end if;
  update private.import_attempts set lease_until=now()-interval '1 second' where draft_id=da and idempotency_key=ka;
  lease_a := (public.reserve_extract(a,da,ka)->>'lease')::uuid;
  if lease_a is null or lease_a=first_lease or
    exists(select 1 from private.usage_daily where subject=a and day=date '2099-06-14')
  then raise exception 'An interrupted pre-dispatch lease was not recovered without charge'; end if;

  update private.import_attempts set lease_until=after_midnight+interval '60 seconds' where draft_id=da;
  result := private.dispatch_extract_at(a,da,ka,first_lease,before_midnight);
  if result is distinct from 'busy' then raise exception 'A stale pre-dispatch lease could charge'; end if;
  result := private.dispatch_extract_at(a,da,ka,lease_a,before_midnight);
  if result is distinct from 'dispatching' then raise exception 'Initial dispatch failed'; end if;

  lease_a2 := (public.reserve_extract(a,da2,ka2)->>'lease')::uuid;
  lease_b := (public.reserve_extract(b,db,kb)->>'lease')::uuid;
  lease_c := (public.reserve_extract(c,dc,kc)->>'lease')::uuid;
  update private.import_attempts set lease_until=after_midnight+interval '60 seconds' where draft_id in (da2,db,dc);
  if private.dispatch_extract_at(a,da2,ka2,lease_a2,before_midnight) is distinct from 'capped' then
    raise exception 'An additional source workflow bypassed the per-account limit';
  end if;
  if private.dispatch_extract_at(b,db,kb,lease_b,before_midnight) is distinct from 'dispatching' then
    raise exception 'Second account could not claim available project capacity';
  end if;
  if private.dispatch_extract_at(c,dc,kc,lease_c,before_midnight) is distinct from 'capped' then
    raise exception 'Project limit was not enforced';
  end if;

  -- An interruption after dispatch is ambiguous and consumes the original claim once.
  update private.import_attempts set lease_until=now()-interval '1 second' where draft_id=da and idempotency_key=ka;
  if public.reserve_extract(a,da,ka)->>'state' is distinct from 'ambiguous'
    or private.dispatch_extract_at(a,da,ka,lease_a,after_midnight) is distinct from 'busy'
  then raise exception 'Post-dispatch restart became a second paid call'; end if;

  -- Complete a different reservation after crossing the local date. Settlement must use its saved date.
  if public.settle_extract(b,db,kb,lease_b,'confirmed_failure') is distinct from 'confirmed_failure'
    or public.settle_extract(b,db,kb,lease_b,'confirmed_failure') is distinct from 'confirmed_failure'
  then raise exception 'Confirmed failure is not replay-safe'; end if;
  if (select used from private.usage_daily where scope='ai_user' and subject=b and day=date '2099-06-14') is distinct from 0
    or exists(select 1 from private.usage_daily where scope='ai_user' and subject=b and day=date '2099-06-15')
    or (select used from private.usage_daily where scope='ai_user' and subject=a and day=date '2099-06-14') is distinct from 1
    or (select used from private.usage_daily where scope='ai_project' and subject=global_subject and day=date '2099-06-14') is distinct from 1
  then raise exception 'Refund changed the wrong day, missed project capacity, or refunded twice'; end if;

  -- The authorized attachment lookup rejects expiry even before the cleanup workflow runs.
  doomed:=a::text||'/'||da2::text||'/'||gen_random_uuid()::text||'.jpg';
  insert into private.import_attachments(key,owner_id,draft_id,mime,expires_at)
  values(doomed,a,da2,'image/jpeg',now()-interval '1 second');
  update private.imports set attachment_key=doomed where id=da2;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
  if public.authorize_attachment(doomed) is not null then raise exception 'Expired attachment authorized'; end if;

  if has_function_privilege('authenticated','public.reserve_extract(uuid,uuid,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.dispatch_extract(uuid,uuid,uuid,uuid)','EXECUTE')
  then raise exception 'Browser can claim privileged quota'; end if;
end
$$;
rollback;
