grant usage, create on schema public to gjh_ingest_writer;
grant create on schema private to gjh_ingest_writer;
grant select on private.cities, private.localities, private.properties, private.curator_roles,
  private.visible_vacancies to gjh_ingest_writer;
grant select (singleton, ingest_llm_limit, ingest_geocode_limit) on private.ai_settings to gjh_ingest_writer;
grant select, insert, update on private.usage_daily to gjh_ingest_writer;
grant select (id) on private.share_requests to gjh_ingest_writer;
grant insert (owner_id, create_key, input_kind, preview, flags, state, ingest_item_id)
  on private.share_requests to gjh_ingest_writer;
grant execute on function private.hunt_actor(), private.is_curator(uuid), private.kolkata_day(timestamptz),
  private.validate_share_preview(jsonb), private.hunt_point(jsonb), private.hunt_charges(jsonb),
  private.permission_path_verified(uuid) to gjh_ingest_writer;

create policy ingest_read_pune on private.cities for select to gjh_ingest_writer using (slug = 'pune');
create policy ingest_read_localities on private.localities for select to gjh_ingest_writer using (
  exists (select 1 from private.cities where id = city_id)
);
create policy ingest_read_pg on private.properties for select to gjh_ingest_writer using (
  is_public and category = 'pg' and exists (select 1 from private.localities where id = locality_id)
);
create policy ingest_read_settings on private.ai_settings for select to gjh_ingest_writer using (singleton);
create policy ingest_usage on private.usage_daily for all to gjh_ingest_writer using (
  scope in ('ingest_llm', 'ingest_geocode') and subject = '00000000-0000-4000-8000-000000000001'
) with check (
  scope in ('ingest_llm', 'ingest_geocode') and subject = '00000000-0000-4000-8000-000000000001'
);
create policy ingest_read_curators on private.curator_roles for select to gjh_ingest_writer using (true);
create policy ingest_read_queue_id on private.share_requests for select to gjh_ingest_writer using (ingest_item_id is not null);
create policy ingest_create_queue_entry on private.share_requests for insert to gjh_ingest_writer with check (
  ingest_item_id is not null and state = 'pending' and input_kind = 'paste'
  and private.is_curator(owner_id)
);

create index ingest_items_normalized_url_idx on private.ingest_items (lower(rtrim(canonical_url, '/')))
  where canonical_url is not null;
create index ingest_items_seen_at_idx on private.ingest_items (seen_at);
create index ingest_clusters_phone_recent_idx on private.ingest_clusters (primary_phone_hash, last_posted_at desc)
  where primary_phone_hash is not null;

create function public.ingest_claim_sources(p_force boolean default false, p_handles text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed jsonb;
  lease_start timestamptz := clock_timestamp();
begin
  with expired as (
    update private.ingest_runs
      set status = 'failed', finished_at = lease_start, lease_until = null, error = 'Run lease expired'
      where status = 'running' and lease_until <= lease_start
      returning source_id
  )
  update private.ingest_sources s
    set consecutive_failures = s.consecutive_failures + 1,
      paused_reason = coalesce(s.paused_reason,
        case when s.consecutive_failures >= 4 then 'Five consecutive run failures' end)
    from expired where s.id = expired.source_id;

  with due as (
    select s.id
    from private.ingest_sources s
    where s.enabled and s.paused_reason is null and s.cadence_minutes > 0
      and (p_handles is null or s.handle = any(p_handles))
      and (p_force is true or s.last_run_at is null
        or s.last_run_at + make_interval(mins => s.cadence_minutes) <= lease_start)
      and not exists (select 1 from private.ingest_runs r where r.source_id = s.id and r.status = 'running')
    order by s.last_run_at nulls first, s.id
    for update of s skip locked
  ), runs as (
    insert into private.ingest_runs (source_id, started_at, lease_until)
    select id, lease_start, lease_start + interval '5 minutes' from due
    on conflict (source_id) where status = 'running' do nothing
    returning id, source_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'run_id', r.id, 'source_id', s.id, 'kind', s.kind, 'handle', s.handle,
    'label', s.label, 'config', s.config, 'cursor', s.cursor, 'cadence_minutes', s.cadence_minutes
  ) order by s.handle), '[]'::jsonb)
  into claimed from runs r join private.ingest_sources s on s.id = r.source_id;
  return claimed;
end
$$;

create function public.ingest_finish_run(
  p_run_id uuid, p_status text, p_stats jsonb, p_cursor jsonb default null, p_pause_reason text default null
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  finished timestamptz := clock_timestamp();
  run_source uuid;
  succeeded boolean := p_status in ('ok', 'partial');
begin
  if p_status is null or p_status not in ('ok', 'partial', 'failed', 'blocked') then
    raise exception using errcode = '22023', message = 'Invalid ingest run status';
  end if;

  update private.ingest_runs r set status = p_status, finished_at = finished, lease_until = null,
    http_status = (p_stats->>'http_status')::integer,
    fetched = coalesce((p_stats->>'fetched')::integer, 0),
    new_items = coalesce((p_stats->>'new_items')::integer, 0),
    dup_items = coalesce((p_stats->>'dup_items')::integer, 0),
    skipped_items = coalesce((p_stats->>'skipped_items')::integer, 0),
    llm_calls = coalesce((p_stats->>'llm_calls')::integer, 0),
    llm_tokens = coalesce((p_stats->>'llm_tokens')::integer, 0),
    geocode_calls = coalesce((p_stats->>'geocode_calls')::integer, 0),
    error = left(p_stats->>'error', 500)
  where r.id = p_run_id and r.status = 'running' and r.lease_until > finished
  returning r.source_id into run_source;
  if not found then return false; end if;

  update private.ingest_sources s set last_run_at = finished,
    last_success_at = case when succeeded then finished else s.last_success_at end,
    cursor = coalesce(nullif(p_cursor, 'null'::jsonb), s.cursor),
    consecutive_failures = case when succeeded then 0 else s.consecutive_failures + 1 end,
    paused_reason = coalesce(s.paused_reason, case
      when p_status = 'blocked' then coalesce(nullif(btrim(p_pause_reason), ''), 'Source access blocked')
      when not succeeded and s.consecutive_failures >= 4 then 'Five consecutive run failures'
    end)
  where s.id = run_source;
  return true;
end
$$;

create function public.ingest_reserve_budget(p_scope text, p_count integer default 1)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  daily_limit integer;
begin
  if p_scope is null or p_scope not in ('ingest_llm', 'ingest_geocode') or p_count is null or p_count < 1 then
    raise exception using errcode = '22023', message = 'Invalid ingest budget reservation';
  end if;

  select case p_scope when 'ingest_llm' then ingest_llm_limit else ingest_geocode_limit end
    into daily_limit from private.ai_settings where singleton;
  if daily_limit is null or p_count > daily_limit then return false; end if;

  insert into private.usage_daily as usage (scope, subject, day, used)
  values (p_scope, '00000000-0000-4000-8000-000000000001', private.kolkata_day(now()), p_count)
  on conflict (scope, subject, day) do update set used = usage.used + excluded.used
    where usage.used <= daily_limit - excluded.used;
  return found;
end
$$;

create function public.ingest_localities()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'name', l.name, 'aliases', l.aliases,
    'lng', extensions.st_x(l.representative_point), 'lat', extensions.st_y(l.representative_point)
  ) order by l.name), '[]'::jsonb)
  from private.localities l join private.cities c on c.id = l.city_id
  where c.slug = 'pune' and l.representative_point is not null
$$;

create function public.ingest_check_item(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text,
  p_phone_hashes text[]
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  existing_id uuid;
  reason text;
  url_key text := lower(rtrim(p_canonical_url, '/'));
  recent timestamptz := now() - interval '21 days';
  phone_clusters integer;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id;
  if found then reason := 'external_id'; end if;

  if reason is null and url_key is not null then
    select i.id into existing_id from private.ingest_items i
      where i.canonical_url is not null and lower(rtrim(i.canonical_url, '/')) = url_key
      order by i.seen_at, i.id limit 1;
    if not found then
      select v.id into existing_id from private.visible_vacancies v
        where lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
    end if;
    if found then reason := 'canonical_url'; end if;
  end if;

  if reason is null and p_text_hash is not null then
    select i.id into existing_id from private.ingest_items i
      where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage <> 'duplicate'
      order by i.seen_at, i.id limit 1;
    if found then reason := 'text_hash'; end if;
  end if;

  if reason is null and length(p_norm_text) >= 40 then
    select i.id into existing_id from private.ingest_items i
      where i.seen_at >= recent and i.stage <> 'duplicate'
        and extensions.similarity(i.norm_text, p_norm_text) >= 0.85
      order by extensions.similarity(i.norm_text, p_norm_text) desc, i.seen_at, i.id limit 1;
    if found then reason := 'similar_text'; end if;
  end if;

  select count(*) into phone_clusters
  from private.ingest_clusters c
  join (
    select id from private.ingest_clusters where primary_phone_hash = any(p_phone_hashes)
    union
    select cluster_id from private.ingest_items where phone_hashes && p_phone_hashes and cluster_id is not null
  ) matches on matches.id = c.id
  where c.last_posted_at >= now() - interval '30 days';
  return jsonb_build_object(
    'duplicate', reason is not null, 'reason', reason, 'existing_id', existing_id, 'phone_clusters_30d', phone_clusters
  );
end
$$;

create function public.ingest_lookup_society(p_locality_id uuid, p_norm_name text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'hit', true, 'id', s.id, 'name', s.name, 'miss', s.miss, 'confidence', s.confidence,
      'lng', extensions.st_x(s.point), 'lat', extensions.st_y(s.point)
    )
    from private.geocoded_societies s join private.cities c on c.id = s.city_id
    where c.slug = 'pune' and (
      (s.locality_id = p_locality_id and (s.norm_name = p_norm_name
        or (not s.miss and extensions.similarity(s.norm_name, p_norm_name) >= 0.72)))
      or (s.locality_id is null and s.norm_name = p_norm_name)
    )
    order by case when s.norm_name = p_norm_name and s.locality_id = p_locality_id then 0
      when s.norm_name = p_norm_name then 1 else 2 end,
      extensions.similarity(s.norm_name, p_norm_name) desc, s.checked_at desc, s.id
    limit 1
  ), jsonb_build_object('hit', false, 'id', null, 'name', null, 'miss', null, 'confidence', null, 'lng', null, 'lat', null))
$$;

create function public.ingest_cache_society(
  p_locality_id uuid, p_name text, p_norm_name text, p_lng double precision, p_lat double precision,
  p_provider text, p_confidence numeric, p_miss boolean
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  pune uuid := (select id from private.cities where slug = 'pune');
  society_id uuid;
begin
  if p_miss is null or coalesce(length(btrim(p_norm_name)), 0) = 0 or coalesce(length(btrim(p_name)), 0) = 0
    or (p_locality_id is not null and not exists (
      select 1 from private.localities where id = p_locality_id and city_id = pune
    )) or (not p_miss and ((p_lng between 73.59 and 74.16 and p_lat between 18.35 and 18.76) is not true))
    or (p_confidence is not null and p_confidence not between 0 and 1)
  then raise exception using errcode = '22023', message = 'Invalid Pune society cache entry'; end if;

  insert into private.geocoded_societies (city_id, locality_id, name, norm_name, point, provider, confidence, miss)
  values (pune, p_locality_id, p_name, p_norm_name,
    case when not p_miss then extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326) end,
    p_provider, p_confidence, p_miss)
  on conflict (city_id, norm_name, locality_id) do update set
    name = excluded.name, point = excluded.point, provider = excluded.provider,
    confidence = excluded.confidence, miss = excluded.miss, checked_at = now()
  returning id into society_id;
  return society_id;
end
$$;

create function public.ingest_save_item(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  source uuid := (p_item->>'source_id')::uuid;
  run uuid := (p_item->>'run_id')::uuid;
  external_key text := p_item->>'external_id';
  url text := p_item->>'canonical_url';
  content_hash text := p_item->>'text_hash';
  item_stage text := coalesce(p_item->>'stage', 'fetched');
  locality uuid := (p_item->>'locality_id')::uuid;
  item_category private.catalog_category := (p_item->>'category')::private.catalog_category;
  rent integer := (p_item->>'rent_inr')::integer;
  posted timestamptz := coalesce((p_item->>'posted_at')::timestamptz, now());
  phones text[] := array(select jsonb_array_elements_text(coalesce(nullif(p_item->'phone_hashes', 'null'), '[]')));
  flags text[] := array(select jsonb_array_elements_text(coalesce(nullif(p_item->'flags', 'null'), '[]')));
  cluster uuid;
  curator uuid;
  preview jsonb := nullif(p_item->'preview', 'null');
  share_id uuid;
begin
  if run is not null then
    perform 1 from private.ingest_runs r where r.id = run and r.source_id = source
      and r.status = 'running' and r.lease_until > clock_timestamp() for share;
    if not found then raise exception using errcode = 'PT409', message = 'Ingest run lease no longer active'; end if;
  end if;

  -- Serialize exact duplicates across overlapping runs and curator publication.
  if url is not null then perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(url, '/')), 93412)); end if;
  if content_hash is not null then perform pg_advisory_xact_lock(hashtextextended(content_hash, 93413)); end if;
  if item_stage <> 'duplicate' and (public.ingest_check_item(source, external_key, url, content_hash,
    p_item->>'norm_text', phones)->>'duplicate')::boolean then
    item_stage := 'duplicate';
  end if;

  if item_stage = 'queued' then
    select user_id into curator from private.curator_roles order by user_id limit 1;
    if preview is not null and curator is not null then
      begin
        preview := private.validate_share_preview(preview);
      exception when invalid_parameter_value or invalid_text_representation then
        preview := null;
      end;
    end if;
    if preview is null or curator is null then
      item_stage := 'extracted';
      flags := array_append(flags, case when curator is null then 'no_curator' else 'invalid_preview' end);
    end if;
  end if;

  insert into private.ingest_items (
    source_id, run_id, external_id, canonical_url, posted_at, raw_text, norm_text, text_hash, phone_hashes,
    stage, extraction, usage, locality_id, society_id, point, precision, flags, would_auto_publish
  ) values (
    source, run, external_key, url, (p_item->>'posted_at')::timestamptz, p_item->>'raw_text', p_item->>'norm_text',
    content_hash, phones, item_stage, nullif(p_item->'extraction', 'null'), nullif(p_item->'usage', 'null'),
    locality, (p_item->>'society_id')::uuid, private.hunt_point(p_item->'point'),
    (p_item->>'precision')::private.pin_precision, flags,
    item_stage = 'queued' and coalesce((p_item->>'would_auto_publish')::boolean, false)
  ) on conflict (source_id, external_id) do nothing returning * into item;

  if not found then
    select * into strict item from private.ingest_items i where i.source_id = source and i.external_id = external_key;
  else
    if item_stage in ('extracted', 'queued') and phones[1] is not null and locality is not null
      and item_category is not null and rent is not null then
      perform pg_advisory_xact_lock(hashtextextended(phones[1] || ':' || locality || ':' || item_category::text, 93414));
      select c.id into cluster from private.ingest_clusters c
        where c.primary_phone_hash = phones[1] and c.locality_id = locality and c.category = item_category
          and c.last_posted_at >= now() - interval '21 days'
          and rent::numeric between c.rent_inr::numeric * 0.95 and c.rent_inr::numeric * 1.05
        order by abs(c.rent_inr::numeric - rent), c.last_posted_at desc, c.id limit 1;
      if found then
        update private.ingest_clusters set first_posted_at = least(first_posted_at, posted),
          last_posted_at = greatest(last_posted_at, posted) where id = cluster;
      else
        insert into private.ingest_clusters (locality_id, category, rent_inr, bhk, primary_phone_hash, first_posted_at, last_posted_at)
        values (locality, item_category, rent, (p_item->>'bhk')::smallint, phones[1], posted, posted) returning id into cluster;
      end if;
    end if;

    if item_stage = 'queued' then
      insert into private.share_requests (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags)
      values (curator, gen_random_uuid(), 'pending', 'paste', item.id, preview, flags) returning id into share_id;
    end if;

    if cluster is not null or share_id is not null then
      update private.ingest_items set cluster_id = cluster, share_request_id = share_id where id = item.id returning * into item;
    end if;
  end if;

  return jsonb_build_object('id', item.id, 'stage', item.stage, 'share_request_id', item.share_request_id, 'cluster_id', item.cluster_id);
end
$$;

create function public.ingest_purge_expired()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  removed integer;
begin
  update private.ingest_items set raw_text = null where raw_text is not null and purge_after <= now();
  get diagnostics removed = row_count;
  return removed;
end
$$;

create function public.ingest_dashboard()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;

  with run_totals as (
    select source_id, sum(fetched) as fetched, sum(new_items) as new_items,
      count(*) filter (where status in ('ok', 'partial')) as successful
    from private.ingest_runs where finished_at >= now() - interval '24 hours' group by source_id
  ), health as (
    select s.id, s.kind, s.handle, s.label, s.enabled, s.cadence_minutes, s.expected_daily,
      s.last_run_at, s.last_success_at, s.paused_reason, s.consecutive_failures,
      latest.status as last_status, latest.error as last_error,
      coalesce(t.fetched, 0) as fetched_24h, coalesce(t.new_items, 0) as new_items_24h,
      (s.enabled and s.paused_reason is null and s.cadence_minutes > 0 and s.expected_daily > 0
        and coalesce(t.successful, 0) > 0 and coalesce(t.fetched, 0) = 0) as silent_zero
    from private.ingest_sources s left join run_totals t on t.source_id = s.id
    left join lateral (
      select status, error from private.ingest_runs where source_id = s.id order by started_at desc, id limit 1
    ) latest on true
  )
  select jsonb_build_object(
    'sources', coalesce((select jsonb_agg(to_jsonb(h) order by h.handle) from health h), '[]'::jsonb),
    'stage_counts_24h', coalesce((select jsonb_object_agg(stage, total) from (
      select stage, count(*) as total from private.ingest_items where seen_at >= now() - interval '24 hours' group by stage
    ) counts), '{}'::jsonb),
    'silent_zero', coalesce((select jsonb_agg(handle order by handle) from health where silent_zero), '[]'::jsonb)
  ) into result;
  return result;
end
$$;

-- Restrict the writer's Vault access to the two invocation secrets.
create view private.ingest_poll_vault with (security_barrier = true) as
  select name, decrypted_secret from vault.decrypted_secrets
  where name in ('ingest_poll_url', 'ingest_poll_secret');
revoke all on private.ingest_poll_vault from public, anon, authenticated, service_role;
grant select on private.ingest_poll_vault to gjh_ingest_writer;
grant usage on schema net to gjh_ingest_writer;
grant execute on function net.http_post(text, jsonb, jsonb, jsonb, integer) to gjh_ingest_writer;

create function private.trigger_ingest_poll()
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  poll_url text;
  invocation_secret text;
begin
  select rtrim(decrypted_secret, '/') into poll_url from private.ingest_poll_vault where name = 'ingest_poll_url';
  select decrypted_secret into invocation_secret from private.ingest_poll_vault where name = 'ingest_poll_secret';
  if poll_url is null or invocation_secret is null then return null; end if;
  if poll_url !~ '^https://[a-z0-9]{20}[.]supabase[.]co(/functions/v1/ingest-poll)?$'
    or length(invocation_secret) not between 32 and 128 then
    raise exception 'Configure the ingest poll Vault URL and invocation secret';
  end if;
  if poll_url not like '%/ingest-poll' then poll_url := poll_url || '/functions/v1/ingest-poll'; end if;
  return net.http_post(
    url := poll_url, body := '{}'::jsonb, timeout_milliseconds := 140000,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-ingest-secret', invocation_secret)
  );
end
$$;

alter function public.ingest_claim_sources(boolean, text[]) owner to gjh_ingest_writer;
alter function public.ingest_finish_run(uuid, text, jsonb, jsonb, text) owner to gjh_ingest_writer;
alter function public.ingest_reserve_budget(text, integer) owner to gjh_ingest_writer;
alter function public.ingest_localities() owner to gjh_ingest_writer;
alter function public.ingest_check_item(uuid, text, text, text, text, text[]) owner to gjh_ingest_writer;
alter function public.ingest_lookup_society(uuid, text) owner to gjh_ingest_writer;
alter function public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean)
  owner to gjh_ingest_writer;
alter function public.ingest_save_item(jsonb) owner to gjh_ingest_writer;
alter function public.ingest_purge_expired() owner to gjh_ingest_writer;
alter function public.ingest_dashboard() owner to gjh_ingest_writer;
alter function private.trigger_ingest_poll() owner to gjh_ingest_writer;

revoke create on schema private, public from gjh_ingest_writer;

revoke all on function public.ingest_claim_sources(boolean, text[]),
  public.ingest_finish_run(uuid, text, jsonb, jsonb, text), public.ingest_reserve_budget(text, integer),
  public.ingest_localities(), public.ingest_check_item(uuid, text, text, text, text, text[]),
  public.ingest_lookup_society(uuid, text),
  public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean),
  public.ingest_save_item(jsonb), public.ingest_purge_expired(), public.ingest_dashboard(), private.trigger_ingest_poll()
  from public, anon, authenticated, service_role;
grant execute on function public.ingest_claim_sources(boolean, text[]),
  public.ingest_finish_run(uuid, text, jsonb, jsonb, text), public.ingest_reserve_budget(text, integer),
  public.ingest_localities(), public.ingest_check_item(uuid, text, text, text, text, text[]),
  public.ingest_lookup_society(uuid, text),
  public.ingest_cache_society(uuid, text, text, double precision, double precision, text, numeric, boolean),
  public.ingest_save_item(jsonb), public.ingest_purge_expired()
  to service_role;
grant execute on function public.ingest_dashboard() to authenticated;

grant execute on function private.trigger_ingest_poll() to postgres;

select cron.schedule('gharjanahai-ingest-poll', '*/30 * * * *', 'select private.trigger_ingest_poll()');
