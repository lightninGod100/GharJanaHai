alter table private.ai_settings alter column ingest_llm_limit set default 1500;
update private.ai_settings set ingest_llm_limit = 1500 where singleton;

alter table private.chrome_push_inbox add column retry_after timestamptz;
create index chrome_push_inbox_retry_after on private.chrome_push_inbox (retry_after)
  where state = 'pending' and attempts < 3;

create or replace function public.claim_chrome_push_batch(p_limit int default 15)
returns setof private.chrome_push_inbox language plpgsql security definer set search_path = '' as $$
begin
  -- Retire items whose final lease expired before a worker could report its outcome.
  with exhausted as (
    select id from private.chrome_push_inbox
    where state = 'processing' and claimed_at < now() - interval '10 minutes' and attempts >= 3
    for update skip locked
  )
  update private.chrome_push_inbox inbox
  set state = 'failed', last_error = 'Final processing lease expired', processed_at = now(), claimed_at = null
  from exhausted where inbox.id = exhausted.id;

  return query
  with available as (
    select id from private.chrome_push_inbox
    where attempts < 3 and (retry_after is null or retry_after <= now()) and (
      state = 'pending' or (state = 'processing' and claimed_at < now() - interval '10 minutes')
    )
    order by created_at, id
    limit greatest(1, least(25, coalesce(p_limit, 15)))
    for update skip locked
  )
  update private.chrome_push_inbox inbox
  set state = 'processing', attempts = inbox.attempts + 1, claimed_at = now(), retry_after = null
  from available where inbox.id = available.id
  returning inbox.*;
end
$$;

-- Match the claim timestamp as well as the attempt, which can be reused after a refund.
create function public.finish_chrome_push_item(
  p_id uuid, p_state text, p_error text, p_attempt int, p_claimed_at timestamptz
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_state is null or p_state not in ('done', 'failed', 'pending', 'deferred', 'released') then
    raise exception 'Invalid inbox outcome';
  end if;

  update private.chrome_push_inbox
  set state = case
      when p_state in ('deferred', 'released') then 'pending'
      when p_state = 'pending' and attempts >= 3 then 'failed'
      else p_state
    end,
    attempts = attempts - case when p_state in ('deferred', 'released') then 1 else 0 end,
    last_error = case p_state
      when 'done' then null
      when 'deferred' then 'Daily LLM limit reached; paused until midnight IST'
      when 'released' then last_error
      else p_error
    end,
    processed_at = case when p_state in ('deferred', 'released') or
      (p_state = 'pending' and attempts < 3) then null else now() end,
    claimed_at = null,
    retry_after = case
      when p_state = 'deferred' then (private.kolkata_day(now()) + 1)::timestamp at time zone 'Asia/Kolkata'
      when p_state = 'pending' and attempts < 3 then now() + interval '2 minutes'
      else null
    end
  where id = p_id and state = 'processing' and (p_attempt is null or attempts = p_attempt)
    and (p_claimed_at is null or claimed_at = p_claimed_at);
  return found;
end
$$;

revoke all on function public.finish_chrome_push_item(uuid, text, text, int, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.finish_chrome_push_item(uuid, text, text, int, timestamptz) to service_role;

create or replace function public.finish_chrome_push_item(
  p_id uuid, p_state text, p_error text default null, p_attempt int default null
)
returns boolean language sql security definer set search_path = '' as $$
  select public.finish_chrome_push_item(p_id,
    case when p_state = 'pending' and p_error = 'Ingest LLM daily budget exhausted' then 'deferred' else p_state end,
    p_error, p_attempt, null::timestamptz)
$$;

create or replace function private.trigger_chrome_push_drain()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  poll_url text;
  invocation_secret text;
begin
  if not exists (
    select 1 from private.chrome_push_inbox
    where (state = 'pending' and attempts < 3 and (retry_after is null or retry_after <= now()))
      or (state = 'processing' and claimed_at < now() - interval '10 minutes')
  ) then return null; end if;

  select rtrim(decrypted_secret, '/') into poll_url from vault.decrypted_secrets where name = 'ingest_poll_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name = 'ingest_poll_secret';
  if poll_url is null or invocation_secret is null then return null; end if;
  if poll_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128 then
    raise exception 'Configure the ingest poll Vault URL and invocation secret';
  end if;
  return net.http_post(
    url := regexp_replace(poll_url, '/functions/v1/ingest-poll$', '') || '/functions/v1/chrome-push',
    body := '{"action":"drain","limit":25}'::jsonb, timeout_milliseconds := 120000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end
$$;

select cron.schedule('chrome_push_drain', '* * * * *', 'select private.trigger_chrome_push_drain()');
