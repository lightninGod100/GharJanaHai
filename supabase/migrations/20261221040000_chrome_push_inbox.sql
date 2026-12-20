create table private.chrome_push_inbox (
  id uuid primary key default gen_random_uuid(),
  source_handle text not null,
  platform text not null,
  external_id text not null,
  canonical_url text,
  posted_at timestamptz,
  raw_text text not null,
  photos jsonb not null default '[]'::jsonb,
  state text not null default 'pending' check (state in ('pending', 'processing', 'done', 'failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  claimed_at timestamptz,
  unique (source_handle, external_id)
);

alter table private.chrome_push_inbox enable row level security;
revoke all on private.chrome_push_inbox from public, anon, authenticated, service_role;
create index chrome_push_inbox_work on private.chrome_push_inbox (created_at, id)
  where state in ('pending', 'processing');

create function public.enqueue_chrome_push_batch(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inserted int;
begin
  insert into private.chrome_push_inbox (source_handle, platform, external_id, canonical_url, posted_at, raw_text, photos)
  select item.source_handle, item.platform, item.external_id, item.canonical_url, item.posted_at,
    item.raw_text, coalesce(item.photos, '[]'::jsonb)
  from jsonb_to_recordset(p_items) as item(
    source_handle text, platform text, external_id text, canonical_url text,
    posted_at timestamptz, raw_text text, photos jsonb
  )
  order by item.source_handle, item.external_id
  on conflict (source_handle, external_id) do nothing;
  get diagnostics inserted = row_count;
  return jsonb_build_object('enqueued', inserted, 'duplicate', jsonb_array_length(p_items) - inserted);
end
$$;

create function public.claim_chrome_push_batch(p_limit int default 15)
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
    where attempts < 3 and (
      state = 'pending' or (state = 'processing' and claimed_at < now() - interval '10 minutes')
    )
    order by created_at, id
    limit greatest(1, least(25, coalesce(p_limit, 15)))
    for update skip locked
  )
  update private.chrome_push_inbox inbox
  set state = 'processing', attempts = inbox.attempts + 1, claimed_at = now()
  from available where inbox.id = available.id
  returning inbox.*;
end
$$;

create function public.finish_chrome_push_item(
  p_id uuid, p_state text, p_error text default null, p_attempt int default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_state is null or p_state not in ('done', 'failed', 'pending') then
    raise exception 'Invalid inbox outcome';
  end if;

  update private.chrome_push_inbox
  set state = case when p_state = 'pending' and attempts >= 3 then 'failed' else p_state end,
    last_error = case when p_state = 'done' then null else p_error end,
    processed_at = case when p_state = 'pending' and attempts < 3 then null else now() end,
    claimed_at = null
  where id = p_id and state = 'processing' and (p_attempt is null or attempts = p_attempt);
  return found;
end
$$;

revoke all on function public.enqueue_chrome_push_batch(jsonb), public.claim_chrome_push_batch(int),
  public.finish_chrome_push_item(uuid, text, text, int) from public, anon, authenticated, service_role;
grant execute on function public.enqueue_chrome_push_batch(jsonb), public.claim_chrome_push_batch(int),
  public.finish_chrome_push_item(uuid, text, text, int) to service_role;

create function private.trigger_chrome_push_drain()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  poll_url text;
  invocation_secret text;
begin
  select rtrim(decrypted_secret, '/') into poll_url from vault.decrypted_secrets where name = 'ingest_poll_url';
  select decrypted_secret into invocation_secret from vault.decrypted_secrets where name = 'ingest_poll_secret';
  if poll_url is null or invocation_secret is null then return null; end if;
  if poll_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128 then
    raise exception 'Configure the ingest poll Vault URL and invocation secret';
  end if;
  return net.http_post(
    url := regexp_replace(poll_url, '/functions/v1/ingest-poll$', '') || '/functions/v1/chrome-push',
    body := '{"action":"drain","limit":15}'::jsonb, timeout_milliseconds := 120000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end
$$;

alter function private.trigger_chrome_push_drain() owner to postgres;
revoke execute on function private.trigger_chrome_push_drain() from public, anon, authenticated, service_role;
grant execute on function private.trigger_chrome_push_drain() to postgres;

select cron.schedule('chrome_push_drain', '*/5 * * * *', 'select private.trigger_chrome_push_drain()');
