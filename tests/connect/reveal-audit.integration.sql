-- Isolated accounting verification for S5-03, rolled back by the final statement.
begin;
do $$
declare
  actor uuid:=gen_random_uuid();
  listing uuid:=gen_random_uuid();
  first_path uuid:=gen_random_uuid();
  before_midnight timestamptz:='2099-06-14 23:59:59+05:30';
  after_midnight timestamptz:='2099-06-15 00:00:01+05:30';
begin
  insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  values(actor,'authenticated','authenticated','s5-quota-'||actor||'@example.invalid','{}','{}',now(),now());
  perform private.claim_contact_reveal(actor,listing,first_path,before_midnight);
  for i in 1..9 loop
    perform private.claim_contact_reveal(actor,listing,gen_random_uuid(),before_midnight);
  end loop;
  perform private.claim_contact_reveal(actor,listing,first_path,before_midnight);
  begin
    perform private.claim_contact_reveal(actor,listing,gen_random_uuid(),before_midnight);
    raise exception 'Distinct reveal exceeded the daily limit';
  exception when sqlstate 'PT429' then null;
  end;
  if (select used from private.usage_daily where scope='contact_reveal' and subject=actor and day=date '2099-06-14') is distinct from 10
    or (select count(*) from private.contact_reveal_audit where viewer_id=actor and day=date '2099-06-14')<>11
    or (select count(*) from private.contact_reveal_audit where viewer_id=actor and contact_path_id=first_path)<>2
  then raise exception 'Quota or replay audit state did not match permitted disclosures'; end if;

  perform private.claim_contact_reveal(actor,listing,first_path,after_midnight);
  if (select used from private.usage_daily where scope='contact_reveal' and subject=actor and day=date '2099-06-15') is distinct from 1
    or not exists(select 1 from private.contact_reveal_audit where viewer_id=actor and day=date '2099-06-15' and revealed_at=after_midnight)
  then raise exception 'Kolkata day boundary was not applied'; end if;

  if exists(select 1 from information_schema.columns where table_schema='private' and table_name='contact_reveal_audit'
    and column_name in ('handle','contact_handle','contact_value')) then raise exception 'Audit stores contact material'; end if;
  if has_function_privilege('authenticated','private.claim_contact_reveal(uuid,uuid,uuid,timestamptz)','EXECUTE')
    or has_table_privilege('authenticated','private.contact_reveal_audit','SELECT')
  then raise exception 'Browser can bypass reveal authorization'; end if;
end
$$;
rollback;
