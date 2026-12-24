select extensions.similarity('a', 'b');

-- Keep the trigram threshold scoped to this function, including its calls from ingest_save_item.
create or replace function public.ingest_check_item(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text,
  p_phone_hashes text[]
)
returns jsonb language plpgsql stable security definer set search_path = '' set pg_trgm.similarity_threshold = '0.85' as $$
declare
  existing_id uuid;
  reason text;
  url_key text := lower(rtrim(p_canonical_url, '/'));
  recent timestamptz := now() - interval '21 days';
  phone_clusters integer;
  heal jsonb;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id
      and (i.stage <> 'failed' or i.run_id is not null);
  if found then reason := 'external_id'; end if;

  -- A channel URL without a post ID is shared by distinct posts.
  if reason is null and url_key is not null
    and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
    select i.id into existing_id from private.ingest_items i
      where i.canonical_url is not null and i.stage <> 'failed' and lower(rtrim(i.canonical_url, '/')) = url_key
      order by i.seen_at, i.id limit 1;
    if not found then
      select v.id into existing_id from private.visible_vacancies v
        where lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
    end if;
    if found then reason := 'canonical_url'; end if;
  end if;

  if reason is null and p_text_hash is not null then
    select i.id into existing_id from private.ingest_items i
      where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
      order by i.seen_at, i.id limit 1;
    if found then reason := 'text_hash'; end if;
  end if;

  if reason is null and length(p_norm_text) >= 40 then
    select i.id into existing_id from private.ingest_items i
      where i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
        and i.norm_text operator(extensions.%) p_norm_text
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
  if reason in ('external_id', 'text_hash', 'similar_text') and private.usable_post_url(p_canonical_url)
    and url_key ~ '^https://(www[.])?facebook[.]com/' then
    select jsonb_build_object('id', i.id, 'stage', i.stage, 'text', i.raw_text,
      'flags', array_remove(i.flags || coalesce(request.flags, '{}'::text[]), 'source_link_missing'),
      'needs_rent_check', true,
      'rent', (select charge->'amount_inr' from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type' = 'rent' and charge->>'state' = 'amount' limit 1))
    into heal
    from private.ingest_items i
    join private.ingest_sources source on source.id = i.source_id and source.kind = 'chrome_push'
      and source.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr')
    left join private.share_requests request on request.id = i.share_request_id
    where i.id = existing_id and i.source_id = p_source_id and i.run_id is null
      and i.stage in ('queued', 'extracted') and nullif(btrim(i.canonical_url), '') is null
      and (i.stage = 'extracted' or request.state = 'pending'
        or (request.state = 'held' and i.seen_at > now() - interval '7 days'))
      and not exists (select 1 from private.ingest_items linked
        where linked.canonical_url is not null and lower(rtrim(linked.canonical_url, '/')) = url_key)
      and not exists (select 1 from private.visible_vacancies linked
        where lower(rtrim(linked.source_url, '/')) = url_key);
  end if;

  return jsonb_build_object(
    'duplicate', reason is not null, 'reason', reason, 'existing_id', existing_id, 'phone_clusters_30d', phone_clusters, 'link_heal', heal
  );
end
$$;

create or replace function public.ingest_save_item(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<save_item>>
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
  request_state text := 'pending';
  request_reason text;
  duplicate_check jsonb;
  chrome_link_heal boolean := coalesce((p_item->>'chrome_link_heal')::boolean, false);
begin
  if run is not null then
    -- A poll claimed just before the pause must not refill the queue during the cleanup.
    perform 1 from private.ingest_sources s where s.id = source and s.handle ~* '^flatmate($|[_:-])'
      and s.kind = 'portal_search' and s.enabled for share;
    if not found and exists (select 1 from private.ingest_sources s where s.id = source
      and s.handle ~* '^flatmate($|[_:-])' and s.kind = 'portal_search') then
      return jsonb_build_object('stage', 'skipped_prefilter');
    end if;
    perform 1 from private.ingest_runs r where r.id = run and r.source_id = source
      and r.status = 'running' and r.lease_until > clock_timestamp() for share;
    if not found then raise exception using errcode = 'PT409', message = 'Ingest run lease no longer active'; end if;
  end if;

  -- Serialize exact duplicates across overlapping runs and curator publication.
  if url is not null then perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(url, '/')), 93412)); end if;
  if content_hash is not null then perform pg_advisory_xact_lock(hashtextextended(content_hash, 93413)); end if;
  if chrome_link_heal then
    perform pg_advisory_xact_lock(hashtextextended(source::text || ':' || external_key, 93415));
  end if;
  if item_stage <> 'duplicate' or (chrome_link_heal and url is not null) then
    duplicate_check := public.ingest_check_item(source, external_key, url, content_hash, p_item->>'norm_text', phones);
    if chrome_link_heal and duplicate_check->'link_heal' <> 'null'::jsonb then
      -- The earlier linkless capture may have committed during this capture's extraction.
      return jsonb_build_object('stage', 'duplicate', 'link_heal', duplicate_check->'link_heal');
    end if;
    if (duplicate_check->>'duplicate')::boolean then item_stage := 'duplicate'; end if;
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
    source_id, run_id, external_id, canonical_url, posted_at, seen_at, raw_text, norm_text, text_hash, phone_hashes,
    stage, extraction, usage, locality_id, society_id, point, precision, flags, would_auto_publish
  ) values (
    source, run, external_key, url, (p_item->>'posted_at')::timestamptz,
    coalesce((p_item->>'seen_at')::timestamptz, now()), p_item->>'raw_text', p_item->>'norm_text',
    content_hash, phones, item_stage, nullif(p_item->'extraction', 'null'), nullif(p_item->'usage', 'null'),
    locality, (p_item->>'society_id')::uuid, private.hunt_point(p_item->'point'),
    (p_item->>'precision')::private.pin_precision, flags,
    item_stage = 'queued' and coalesce((p_item->>'would_auto_publish')::boolean, false)
  ) on conflict (source_id, external_id) do update set
    canonical_url = excluded.canonical_url, posted_at = excluded.posted_at, seen_at = excluded.seen_at,
    raw_text = excluded.raw_text, norm_text = excluded.norm_text, text_hash = excluded.text_hash,
    phone_hashes = excluded.phone_hashes, stage = excluded.stage, extraction = excluded.extraction,
    usage = excluded.usage, locality_id = excluded.locality_id, society_id = excluded.society_id,
    point = excluded.point, precision = excluded.precision, flags = excluded.flags,
    would_auto_publish = excluded.would_auto_publish
  where ingest_items.stage = 'failed' and ingest_items.run_id is null and excluded.run_id is null
  returning * into item;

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
      if item.canonical_url is null and run is null and exists (
        select 1 from private.ingest_sources s where s.id = source
          and s.kind = 'chrome_push' and s.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr',
          'reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')
      ) then
        if not ('source_link_missing' = any(flags)) then
          flags := array_append(flags, 'source_link_missing');
        end if;
        update private.ingest_items set flags = save_item.flags, would_auto_publish = false where id = item.id;
        if item.seen_at > now() - interval '7 days' then
          request_state := 'held';
          request_reason := 'source_link_missing';
        else
          request_state := 'dismissed';
          request_reason := 'source_link_hold_expired';
        end if;
      end if;
      insert into private.share_requests
        (owner_id, create_key, state, input_kind, ingest_item_id, preview, flags, reason, reviewed_at)
      values (curator, gen_random_uuid(), request_state, 'paste', item.id, preview, flags, request_reason,
        case when request_state = 'dismissed' then item.seen_at + interval '7 days' end)
      returning id into share_id;
    end if;

    if cluster is not null or share_id is not null then
      update private.ingest_items set cluster_id = cluster, share_request_id = share_id where id = item.id returning * into item;
    end if;
  end if;

  return jsonb_build_object('id', item.id, 'stage', item.stage, 'share_request_id', item.share_request_id, 'cluster_id', item.cluster_id, 'held', request_state = 'held');
end
$$;

create index if not exists chrome_push_inbox_source_url
  on private.chrome_push_inbox (source_handle, canonical_url)
  where canonical_url is not null;

create or replace function public.enqueue_chrome_push_batch(p_items jsonb, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  push_id uuid;
  inserted integer;
  item_count integer := coalesce(jsonb_array_length(p_items), 0);
  rejected_count integer := coalesce((p_meta->>'rejected')::integer, 0);
begin
  insert into private.chrome_push_batches (
    platform, source_handle, received, enqueued, duplicates, rejected, with_links, with_photos, sort, is_synthetic
  )
  select coalesce(nullif(p_meta->>'platform', ''),
      case when count(distinct item.platform) > 1 then 'mixed' else max(item.platform) end, 'unknown'),
    coalesce(nullif(p_meta->>'source_handle', ''),
      case when count(distinct item.source_handle) > 1 then 'mixed' else max(item.source_handle) end, 'unknown'),
    coalesce((p_meta->>'received')::integer, item_count + rejected_count), 0, 0, rejected_count,
    count(*) filter (where private.usable_post_url(item.canonical_url)),
    count(*) filter (where jsonb_typeof(item.photos) = 'array' and item.photos <> '[]'::jsonb),
    coalesce(nullif(p_meta->>'sort', ''), max(nullif(item.sort, ''))),
    coalesce(bool_and(private.synthetic_capture(item.source_handle, item.platform, item.canonical_url, item.raw_text)), false)
  from jsonb_to_recordset(p_items) as item (
    platform text, source_handle text, canonical_url text, raw_text text, photos jsonb, sort text
  )
  returning id into push_id;

  with items as materialized (
    select item.*, coalesce(private.capture_channel_key(item.platform, item.canonical_url),
      case when nullif(item.channel_key, '') is not null and length(item.channel_key) <= 120 and item.channel_key !~ '[/#?]'
        then private.capture_channel_key(item.platform, case item.platform
          when 'facebook' then 'https://www.facebook.com/groups/'
          when 'reddit' then 'https://www.reddit.com/r/'
          when 'wa_channel' then 'https://whatsapp.com/channel/'
        end || item.channel_key) end) as resolved_key,
      nullif(btrim(left(btrim(regexp_replace(item.channel_label, '[[:cntrl:]]', '', 'g')), 120)), '') as clean_label
    from rows from (jsonb_to_recordset(p_items) as (
      source_handle text, platform text, external_id text, canonical_url text,
      posted_at timestamptz, raw_text text, photos jsonb, seen_at timestamptz, sort text, date_source text,
      channel_key text, channel_label text
    )) with ordinality as item
  ), identified_items as (
    select item.*, coalesce(prior.external_id, item.external_id) as inbox_external_id,
      prior.raw_text as previous_text
    from items item
    left join lateral (
      select inbox.external_id, inbox.raw_text
      from private.chrome_push_inbox inbox
      where inbox.source_handle = item.source_handle and inbox.platform = item.platform and (
        inbox.external_id = item.external_id or (
          inbox.canonical_url = item.canonical_url and private.usable_post_url(item.canonical_url)
          -- A WhatsApp channel URL can identify multiple posts.
          and (item.platform <> 'wa_channel' or item.canonical_url ~* '/channel/[a-z0-9_-]+/[0-9]+/?$')
        )
      )
      order by (inbox.external_id = item.external_id) desc, inbox.created_at, inbox.id
      limit 1
    ) prior on true
  ), saved_channels as (
    insert into private.capture_channels as channel (platform, channel_key, label)
    select distinct on (platform, resolved_key) platform, resolved_key, clean_label
    from items where resolved_key is not null
    order by platform, resolved_key, (clean_label is null), ordinality desc
    on conflict (platform, channel_key) do update set label = excluded.label, updated_at = now()
    where excluded.label is not null and channel.label is distinct from excluded.label
  )
  insert into private.chrome_push_inbox (source_handle, platform, external_id, canonical_url, posted_at, raw_text, photos, seen_at, sort, date_source, batch_id, channel_key)
  select distinct on (item.source_handle, item.inbox_external_id) item.source_handle, item.platform, item.inbox_external_id, item.canonical_url, item.posted_at,
    coalesce(item.raw_text, item.previous_text), coalesce(item.photos, '[]'::jsonb), item.seen_at,
    item.sort, item.date_source, push_id, item.resolved_key
  from identified_items item
  order by item.source_handle, item.inbox_external_id,
    (item.platform = 'facebook' and private.usable_post_url(item.canonical_url)) desc, item.ordinality
  -- Rotate the claim identity for a re-push or link upgrade.
  on conflict (source_handle, external_id) do update
  set id = gen_random_uuid(), canonical_url = coalesce(nullif(btrim(excluded.canonical_url), ''), chrome_push_inbox.canonical_url),
    posted_at = coalesce(excluded.posted_at, chrome_push_inbox.posted_at),
    raw_text = case when chrome_push_inbox.state = 'failed'
      then coalesce(nullif(btrim(excluded.raw_text), ''), chrome_push_inbox.raw_text)
      when length(excluded.raw_text) >= length(chrome_push_inbox.raw_text) then excluded.raw_text
      else chrome_push_inbox.raw_text end,
    photos = case when excluded.photos <> '[]'::jsonb then excluded.photos else chrome_push_inbox.photos end,
    seen_at = coalesce(excluded.seen_at, chrome_push_inbox.seen_at),
    sort = coalesce(excluded.sort, chrome_push_inbox.sort),
    date_source = coalesce(excluded.date_source, chrome_push_inbox.date_source),
    batch_id = excluded.batch_id,
    channel_key = coalesce(excluded.channel_key, chrome_push_inbox.channel_key),
    state = 'pending', attempts = 0, last_error = null, retry_after = null,
    processed_at = null, claimed_at = null, created_at = now()
  where chrome_push_inbox.state = 'failed'
    or (chrome_push_inbox.platform = 'facebook' and excluded.platform = 'facebook'
    and nullif(btrim(chrome_push_inbox.canonical_url), '') is null
    and private.usable_post_url(excluded.canonical_url));
  get diagnostics inserted = row_count;
  update private.chrome_push_batches
  set enqueued = inserted, duplicates = item_count - inserted
  where id = push_id;
  return jsonb_build_object('enqueued', inserted, 'duplicate', item_count - inserted);
end
$$;

create or replace function public.finish_chrome_push_item(
  p_id uuid, p_state text, p_error text, p_attempt int, p_claimed_at timestamptz
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_state is null or p_state not in ('done', 'failed', 'pending', 'deferred', 'released', 'provider_deferred') then
    raise exception 'Invalid inbox outcome';
  end if;

  update private.chrome_push_inbox
  set state = case
      when p_state = 'provider_deferred' and created_at <= now() - interval '24 hours' then 'failed'
      when p_state in ('deferred', 'released', 'provider_deferred') then 'pending'
      when p_state = 'pending' and attempts >= 3 then 'failed'
      else p_state
    end,
    attempts = attempts - case when p_state in ('deferred', 'released') or
      (p_state = 'provider_deferred' and created_at > now() - interval '24 hours') then 1 else 0 end,
    last_error = case p_state
      when 'done' then null
      when 'deferred' then 'Daily LLM limit reached; paused until midnight IST'
      when 'released' then last_error
      else p_error
    end,
    processed_at = case when p_state in ('deferred', 'released') or
      (p_state = 'provider_deferred' and created_at > now() - interval '24 hours') or
      (p_state = 'pending' and attempts < 3) then null else now() end,
    claimed_at = null,
    retry_after = case
      when p_state = 'deferred' then (private.kolkata_day(now()) + 1)::timestamp at time zone 'Asia/Kolkata'
      when p_state = 'provider_deferred' and created_at > now() - interval '24 hours' then now() + interval '15 minutes'
      when p_state = 'pending' and attempts < 3 then now() + interval '2 minutes'
      else null
    end
  where id = p_id and state = 'processing' and (p_attempt is null or attempts = p_attempt)
    and (p_claimed_at is null or claimed_at = p_claimed_at);
  return found;
end
$$;

-- Ashok Nagar is a Chennai match without a city qualifier.
update private.localities locality
set aliases = array_replace(aliases, 'Ashok Nagar', 'Ashok Nagar Bengaluru')
from private.cities city
where locality.city_id = city.id and city.slug = 'bengaluru' and locality.name = 'MG Road'
  and 'Ashok Nagar' = any(aliases);

update private.localities locality
set aliases = locality.aliases || v.alias
from private.cities city, (values
  ('Ashok Nagar Chennai', 'Ashok Nagar'),
  ('KK Nagar Chennai', 'KK Nagar'),
  ('Anna Nagar', 'Annanagar'),
  ('Nungambakkam', 'Nugambakkam'),
  ('Koyambedu', 'Koyambed'),
  ('Perungudi', 'Perugundi'),
  ('Semmencherry', 'Semmenchery')
) as v(name, alias)
where locality.city_id = city.id and city.slug = 'chennai' and locality.name = v.name
  and not (v.alias = any(locality.aliases));

-- OpenStreetMap neighborhood points. Kandanchavadi uses its named OMR stop.
insert into private.localities (city_id, name, aliases, representative_point)
select city.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities city cross join (values
  ('Adambakkam', '{}'::text[], 80.20912, 12.98222), -- OSM node 256202991
  ('Perumbakkam', '{}', 80.19947, 12.90685), -- OSM node 256197952
  ('Kundrathur', '{}', 80.09731, 12.99577), -- OSM node 294073627
  ('Mugalivakkam', '{}', 80.16852, 13.02058), -- OSM node 294073614
  ('Keelkattalai', '{}', 80.18527, 12.95485), -- OSM node 310360632
  ('Kandanchavadi', '{}', 80.24828, 12.96692), -- OSM node 1457114931
  ('Ekkatuthangal', array['Ekkattuthangal', 'Ekkaduthangal'], 80.20655, 13.02425), -- OSM node 364280369
  ('Santhome', array['San Thome'], 80.27574, 13.02984), -- OSM node 247689726
  ('Jafferkhanpet', array['Jaffarkhanpet'], 80.20562, 13.02994), -- OSM node 290741806
  ('Kuthambakkam', '{}', 80.02819, 13.05795), -- OSM node 347468676
  ('Iyyappanthangal', array['Iyappanthangal'], 80.13460, 13.03654) -- OSM node 294073678
) as v(name, aliases, lng, lat)
where city.slug = 'chennai'
on conflict (city_id, name) do nothing;

create or replace function private.refresh_analytics()
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  refreshed_at timestamptz := now();
  today date := private.kolkata_day(refreshed_at);
  rebuild_from date;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0)) then return; end if;
  rebuild_from := case when exists (select 1 from private.analytics_snapshot where singleton)
    then today - 39 else '-infinity'::date end;

  delete from private.analytics_daily where day >= rebuild_from;

  with contact_facts as materialized (
    select cp.listing_id, (array_agg(cp.source_url
        order by (cp.revoked_at is null) desc, cp.verified_at desc nulls last, cp.id)
        filter (where cp.source_url is not null))[1] as source_url,
      max(cp.revoked_at) as revoked_at,
      coalesce(bool_or(cp.source_url ~* 'example[.]invalid'), false) as synthetic
    from private.contact_paths cp group by cp.listing_id
  ), listing_facts as materialized (
    select l.id, l.state, l.first_seen_at, l.expires_at, city.slug as city,
      private.curation_platform(coalesce(contact.source_url, origin.canonical_url), origin.kind, origin.handle) as source,
      case when l.state in ('taken', 'unpublished') then coalesce(l.removed_at, contact.revoked_at) end as removed_ts
    from private.listings l
    join private.localities locality on locality.id = l.locality_id
    join private.cities city on city.id = locality.city_id
    left join contact_facts contact on contact.listing_id = l.id
    left join lateral (
      select i.canonical_url, s.kind, s.handle
      from private.share_requests request
      join lateral (
        select candidate.source_id, candidate.canonical_url, candidate.id
        from private.ingest_items candidate
        where candidate.id = request.ingest_item_id or candidate.share_request_id = request.id
        order by (candidate.id is not distinct from request.ingest_item_id) desc, candidate.id limit 1
      ) i on true
      join private.ingest_sources s on s.id = i.source_id
      where request.listing_id = l.id
      order by request.reviewed_at desc nulls last, request.id, i.id limit 1
    ) origin on true
    where l.state <> 'draft' and not l.is_test and not l.is_demo
      and l.title not ilike '%[test]%' and l.first_seen_at <= refreshed_at
      and not coalesce(contact.synthetic, false) and coalesce(origin.canonical_url, '') not ilike '%example.invalid%'
  ), exits as (
    select l.*, least(removed_ts, expires_at) as exit_at,
      case when expires_at is not null and (removed_ts is null or expires_at <= removed_ts)
        then 'expired' else state end as exit_reason
    from listing_facts l
  ), ingest_facts as (
    select i.id, i.seen_at, i.stage, city.slug as city, capture.id is not null as capture_failed,
      case when i.stage <> 'failed' then capture.processed_at end as capture_failed_at,
      private.curation_platform(i.canonical_url, s.kind, s.handle) as source,
      request.state as review_state, request.reason as review_reason, request.listing_id, request.reviewed_at, published.first_seen_at as published_at,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
    left join private.chrome_push_inbox capture on capture.source_handle = s.handle
      and capture.external_id = i.external_id and capture.state = 'failed' and capture.created_at <= refreshed_at
      and coalesce(capture.canonical_url, '') not ilike '%example.invalid%'
      and capture.raw_text not ilike '%[test]%' and capture.raw_text not ilike '%example.invalid%'
    left join lateral (
      select r.state, r.reason, r.listing_id, r.reviewed_at, r.flags, r.preview
      from private.share_requests r
      where r.id = i.share_request_id or r.ingest_item_id = i.id
      order by (r.id is not distinct from i.share_request_id) desc limit 1
    ) request on true
    left join listing_facts published on published.id = request.listing_id
    where (request.listing_id is null or published.id is not null)
      and i.seen_at <= refreshed_at
      and coalesce(i.canonical_url, '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%example.invalid%'
  ), ingest_outcomes as materialized (
    -- Approval and dismissal are share-request outcomes; both can leave the item queued.
    -- Dated-out entries whose share request is gone or that hold only publishable flags expire out of review.
    select *, case
      when listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published' then null
      when stage = 'failed' or capture_failed then 'failed'
      when review_reason = 'source_link_hold_expired'
        or (review_state = 'held' and seen_at + interval '7 days' <= refreshed_at) then 'source_link_hold_expired'
      when review_state = 'dismissed' then 'dismissed'
      when review_state = 'held' then 'awaiting_source_link'
      when review_state in ('pending', 'needs_changes') or stage in ('queued', 'fetched') then
        case when stage = 'queued' and publish_deadline <= refreshed_at
            and (review_state is null or (review_state = 'pending' and flags <@ array['broker', 'date_estimated', 'rent_on_request']))
            then 'expired_before_publish'
          when 'source_link_missing' = any(flags) then 'source_link_missing'
          when cardinality(flags) > 0 or review_state = 'needs_changes' then 'flagged'
          else 'pending' end
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent') then stage
      when stage = 'extracted' and 'source_link_missing' = any(flags) then 'source_link_missing'
      when stage = 'extracted' then 'incomplete'
      when stage = 'withdrawn' and publish_deadline <= refreshed_at then 'expired_before_publish'
    end as reason
    from ingest_facts
  ), capture_facts as materialized (
    select coalesce(inbox.processed_at, inbox.created_at) as outcome_at, inbox.state,
      private.curation_platform(inbox.canonical_url, source.kind, inbox.source_handle) as source,
      coalesce(city.slug, 'pune') as city
    from private.chrome_push_inbox inbox
    left join lateral (
      select s.id, s.kind, s.city_id from private.ingest_sources s
      where s.handle = inbox.source_handle
      order by (s.kind = 'chrome_push') desc, s.id limit 1
    ) source on true
    left join private.cities city on city.id = source.city_id
    where inbox.state in ('failed', 'pending', 'processing')
      and inbox.created_at <= refreshed_at
      and coalesce(inbox.canonical_url, '') not ilike '%example.invalid%'
      and inbox.raw_text not ilike '%[test]%' and inbox.raw_text not ilike '%example.invalid%'
      and not exists (
        select 1 from private.ingest_items i
        where i.source_id = source.id and i.external_id = inbox.external_id
      )
  ), excluded_sessions as materialized (
    select distinct e.session_id
    from private.analytics_events e
    left join private.user_profiles profile on profile.user_id = e.user_id
    left join private.curator_roles curator on curator.user_id = e.user_id
    where curator.user_id is not null or profile.is_test or profile.email ilike '%@example.invalid'
  ), synthetic_catalog as materialized (
    select 'vacancy' as kind, l.id from private.listings l
    left join contact_facts contact on contact.listing_id = l.id
    where l.is_test or l.is_demo or l.title ilike '%[test]%' or contact.synthetic
    union all
    select 'place', p.id from private.properties p where p.is_demo or p.title ilike '%[test]%'
  ), traffic as materialized (
    select private.kolkata_day(e.created_at) as day, e.event_type, e.session_id
    from private.analytics_events e
    left join lateral (
      select regexp_match(e.path, '^/(listing|place)/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:/|[?#]|$)', 'i') as parts
      where e.listing_id is null and e.path ~* '^/(listing|place)/'
    ) path on true
    where e.event_type in ('page_view', 'listing_view', 'contact_click') and e.created_at <= refreshed_at
      and e.path !~* '^/(curator|analytics)(/|[?#]|$)' and e.path not ilike '%example.invalid%'
      and e.path not ilike '%[test]%'
      and not exists (select 1 from excluded_sessions x where x.session_id = e.session_id)
      and not exists (
        select 1 from synthetic_catalog c
        where c.id = coalesce(e.listing_id, (path.parts[2])::uuid)
          and c.kind = coalesce(e.listing_kind, case lower(path.parts[1]) when 'listing' then 'vacancy' else 'place' end)
      )
  ), raw_daily as (
    select private.kolkata_day(first_seen_at) as day, 'added' as metric, source, city, '' as reason, 1 as value
    from listing_facts
    union all
    select private.kolkata_day(a.first_seen_at), 'archived', a.source, a.city, '', 1
    from private.rentmeup_archive a where a.first_seen_at <= refreshed_at
      and a.canonical_url not ilike '%example.invalid%' and a.title not ilike '%[test]%'
    union all
    select private.kolkata_day(exit_at), 'removed', source, city, exit_reason, 1
    from exits where exit_at <= refreshed_at and exit_reason in ('expired', 'taken', 'unpublished')
    union all
    select private.kolkata_day(p.created_at), 'signups', '', '', '', 1
    from private.user_profiles p
    where not p.is_test and coalesce(p.email, '') not ilike '%@example.invalid%' and p.created_at <= refreshed_at
    union all
    select private.kolkata_day(case reason
      when 'failed' then coalesce(capture_failed_at, seen_at)
      when 'dismissed' then coalesce(reviewed_at, seen_at)
      when 'source_link_hold_expired' then seen_at + interval '7 days'
      when 'expired_before_publish' then publish_deadline else seen_at end), case when reason = 'failed' then 'failed' else 'wasted' end, source, city, reason, 1
    from ingest_outcomes where reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed',
      'incomplete', 'dismissed', 'expired_before_publish', 'source_link_hold_expired')
    union all
    select private.kolkata_day(coalesce(published_at, reviewed_at, seen_at)), 'ingest_published', source, city, '', 1
    from ingest_outcomes where listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published'
    union all
    select private.kolkata_day(outcome_at), 'failed', source, city, 'failed', 1
    from capture_facts where state = 'failed' and outcome_at <= refreshed_at
    union all
    select day, 'traffic', '', '', event_type, count(*)::integer
    from traffic where day >= rebuild_from group by day, event_type
    union all
    select day, 'traffic', '', '', 'sessions', count(distinct session_id)::integer
    from traffic where day >= rebuild_from group by day
  ), inserted as (
    insert into private.analytics_daily (day, metric, source, city, reason, value)
    select day, metric, source, city, reason, sum(value)::integer from raw_daily
    where day between rebuild_from and today group by day, metric, source, city, reason
    returning *
  ), daily as materialized (
    select * from inserted
    union all
    select * from private.analytics_daily where day < rebuild_from
  ), series as (
    select metric, jsonb_agg(jsonb_build_array(day, source, city, reason, value)
      order by day, source, city, reason) as rows
    from daily where day >= today - 89 group by metric
  ), scoped_counts as materialized (
    select metric, source, city, reason, sum(value) as value, min(day) as first_day
    from (
      select metric, source, city, reason, value, day from daily
        where metric <> 'traffic' or reason <> 'sessions'
      union all
      select 'live', source, city, '', 1, null::date from exits where state = 'published' and expires_at > refreshed_at
      union all
      select 'date_unknown_removals', source, city, '', 1, null::date from exits
        where state in ('taken', 'unpublished') and (exit_at is null or exit_at > refreshed_at)
      union all
      select 'review', source, city, reason, 1, null::date from ingest_outcomes
        where reason in ('pending', 'flagged', 'source_link_missing')
      union all
      select 'hold', source, city, reason, 1, null::date from ingest_outcomes
        where reason = 'awaiting_source_link'
      union all
      select 'review', source, city, 'capture_pending', 1, null::date from capture_facts where state <> 'failed'
    ) counts
    group by metric, source, city, reason
  ), totals as (
    select metric, sum(value) as value from scoped_counts group by metric
  ), sessions as (
    select count(distinct session_id) filter (where day >= today - 6) as d7,
      count(distinct session_id) filter (where day >= today - 29) as d30,
      count(distinct session_id) filter (where day >= today - 89) as d90,
      count(distinct session_id) as all_time
    from traffic
  )
  insert into private.analytics_snapshot (singleton, generated_at, payload)
  select true, refreshed_at, jsonb_build_object(
    'as_of_day', today,
    'totals', (select jsonb_object_agg(key.metric, coalesce(t.value, 0))
      from (values ('added'), ('removed'), ('wasted'), ('failed'), ('archived'), ('signups'), ('date_unknown_removals'))
        key(metric) left join totals t using (metric)),
    'live_now', coalesce((select value from totals where metric = 'live'), 0),
    'in_review', jsonb_build_object(
      'total', coalesce((select value from totals where metric = 'review'), 0),
      'source_link_missing', coalesce((select sum(value) from scoped_counts
        where metric = 'review' and reason = 'source_link_missing'), 0)),
    'awaiting_source_link', coalesce((select value from totals where metric = 'hold'), 0),
    'period_sessions', jsonb_build_object('7d', sessions.d7, '30d', sessions.d30, '90d', sessions.d90, 'all', sessions.all_time),
    'daily', (select jsonb_object_agg(key.metric, coalesce(series.rows, '[]'::jsonb))
      from (values ('added'), ('removed'), ('wasted'), ('failed'), ('archived'), ('signups'), ('traffic'), ('ingest_published'))
        key(metric) left join series using (metric)),
    'dimensions', jsonb_build_object(
      'cities', coalesce((select jsonb_agg(distinct city order by city) from scoped_counts where city <> ''), '[]'::jsonb),
      'sources', coalesce((select jsonb_agg(distinct source order by source) from scoped_counts where source <> ''), '[]'::jsonb)),
    'breakdown', coalesce((select jsonb_agg(jsonb_build_array(metric, source, city, reason, value, first_day)
      order by metric, source, city, reason) from scoped_counts), '[]'::jsonb)
  )
  from sessions
  on conflict (singleton) do update set generated_at = excluded.generated_at, payload = excluded.payload;
end
$$;

create or replace function public.dev_recent_push_batches(p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  return (
    with recent as materialized (
      select * from private.chrome_push_batches
      where not is_synthetic and not private.synthetic_capture(source_handle, platform, null, null)
      order by pushed_at desc, id desc
      limit greatest(1, least(50, coalesce(p_limit, 25)))
    ), outcomes as (
      select inbox.batch_id, inbox.state, case
        when listing.state = 'published' or request.state in ('approved', 'revoked') or item.stage = 'published'
          then 'published'
        when inbox.state = 'failed' or item.stage = 'failed' then 'failed'
        when inbox.state <> 'done' then null
        when request.state = 'dismissed' then 'wasted'
        when request.state = 'held' then case when item.seen_at > now() - interval '7 days' then 'held' else 'wasted' end
        when request.state in ('pending', 'needs_changes') then
          -- Match the age cutoff in the curator queue.
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
              < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'extracted')
          or (item.stage in ('queued', 'withdrawn') and
            greatest(item.seen_at, coalesce(item.posted_at + interval '30 days', item.seen_at + interval '23 days')) <= now())
          then 'wasted'
      end as outcome
      from recent
      join private.chrome_push_inbox inbox on inbox.batch_id = recent.id
      left join private.ingest_items item
        on item.source_id = public.ingest_chrome_source(inbox.source_handle) and item.external_id = inbox.external_id
      left join lateral (
        select r.state, r.preview, r.listing_id
        from private.share_requests r
        where r.id = item.share_request_id or r.ingest_item_id = item.id
        order by (r.id = item.share_request_id) desc nulls last
        limit 1
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
      where not private.synthetic_capture(inbox.source_handle, inbox.platform, inbox.canonical_url, inbox.raw_text)
    ), totals as (
      select batch_id, count(*) filter (where state in ('pending', 'processing')) as pending,
        count(*) filter (where state = 'done') as done, count(*) filter (where outcome = 'failed') as failed,
        count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued, count(*) filter (where outcome = 'held') as held, count(*) filter (where outcome = 'wasted') as wasted
      from outcomes group by batch_id
    )
    select jsonb_build_object('fetched_at', now(), 'batches', coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'pushed_at', b.pushed_at, 'platform', b.platform, 'source_handle', b.source_handle,
      'received', b.received, 'enqueued', b.enqueued, 'duplicates', b.duplicates, 'rejected', b.rejected,
      'with_links', b.with_links, 'with_photos', b.with_photos, 'sort', b.sort, 'backfilled', b.backfilled,
      'pending', coalesce(t.pending, 0), 'done', coalesce(t.done, 0), 'failed', coalesce(t.failed, 0),
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'held', coalesce(t.held, 0), 'wasted', coalesce(t.wasted, 0)
    ) order by b.pushed_at desc, b.id desc), '[]'::jsonb))
    from recent b left join totals t on t.batch_id = b.id
  );
end
$$;

create or replace function public.dev_recent_ingest_runs(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  return (
    with recent as materialized (
      select r.id, r.started_at, r.finished_at, r.status, r.http_status,
        r.fetched, r.new_items, r.dup_items, r.skipped_items,
        private.curation_platform(null, s.kind, s.handle) as source, s.handle, s.label
      from private.ingest_runs r
      join private.ingest_sources s on s.id = r.source_id
      where s.kind <> 'chrome_push'
        and not private.synthetic_capture(s.handle, s.kind, null, null)
        and s.handle !~* '(^|[ _.:/-])synthetic($|[ _.:/-])'
      order by r.started_at desc, r.id desc
      limit greatest(1, least(50, coalesce(p_limit, 30)))
    ), outcomes as (
      select r.id, case
        when listing.state = 'published' or request.state in ('approved', 'revoked') or item.stage = 'published'
          then 'published'
        when item.stage = 'failed' then 'failed'
        when request.state = 'dismissed' then 'wasted'
        when request.state in ('pending', 'needs_changes') then
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
            < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent')
          or (item.stage = 'extracted' and r.finished_at is not null)
          or (item.stage in ('queued', 'withdrawn') and
            greatest(item.seen_at, coalesce(item.posted_at + interval '30 days', item.seen_at + interval '23 days')) <= now())
          then 'wasted'
      end as outcome
      from recent r
      join private.ingest_items item on item.run_id = r.id
      left join lateral (
        select sr.state, sr.preview, sr.listing_id
        from private.share_requests sr
        where sr.id = item.share_request_id or sr.ingest_item_id = item.id
        order by (sr.id = item.share_request_id) desc nulls last
        limit 1
      ) request on true
      left join private.listings listing on listing.id = request.listing_id
    ), totals as (
      select id, count(*) filter (where outcome = 'published') as published,
        count(*) filter (where outcome = 'queued') as queued,
        count(*) filter (where outcome = 'wasted') as wasted,
        count(*) filter (where outcome = 'failed') as failed
      from outcomes group by id
    )
    select jsonb_build_object('fetched_at', now(), 'runs', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'started_at', r.started_at, 'finished_at', r.finished_at,
      'duration_ms', round(extract(epoch from r.finished_at - r.started_at) * 1000),
      'source', r.source, 'handle', r.handle, 'label', r.label, 'status', r.status,
      'error', case when r.status in ('failed', 'blocked') then
        case when r.http_status between 400 and 599 then 'HTTP ' || r.http_status
          when r.status = 'blocked' then 'Source blocked' else 'Poll failed' end
      end,
      'fetched_items', r.fetched, 'new_items', r.new_items, 'dup_items', r.dup_items, 'skipped_items', r.skipped_items,
      'published', coalesce(t.published, 0), 'queued', coalesce(t.queued, 0), 'wasted', coalesce(t.wasted, 0), 'failed', coalesce(t.failed, 0)
    ) order by r.started_at desc, r.id desc), '[]'::jsonb))
    from recent r left join totals t on t.id = r.id
  );
end
$$;

create or replace function private.refresh_channel_roi()
returns void language plpgsql security definer set search_path = '' set lock_timeout = '2s' as $$
declare
  refreshed_at timestamptz := now();
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gharjanahai-refresh-channel-roi', 0)) then return; end if;

  with contact_facts as materialized (
    select cp.listing_id, coalesce(bool_or(cp.source_url ~* 'example[.]invalid'), false) as synthetic
    from private.contact_paths cp group by cp.listing_id
  ), listing_facts as materialized (
    select l.id, l.state, l.expires_at
    from private.listings l
    join private.localities locality on locality.id = l.locality_id
    left join contact_facts contact on contact.listing_id = l.id
    left join lateral (
      select i.canonical_url
      from private.share_requests request
      join lateral (
        select candidate.source_id, candidate.canonical_url, candidate.id
        from private.ingest_items candidate
        where candidate.id = request.ingest_item_id or candidate.share_request_id = request.id
        order by (candidate.id is not distinct from request.ingest_item_id) desc, candidate.id limit 1
      ) i on true
      join private.ingest_sources s on s.id = i.source_id
      where request.listing_id = l.id
      order by request.reviewed_at desc nulls last, request.id, i.id limit 1
    ) origin on true
    where l.state <> 'draft' and not l.is_test and not l.is_demo
      and l.title not ilike '%[test]%' and l.first_seen_at <= refreshed_at
      and not coalesce(contact.synthetic, false) and coalesce(origin.canonical_url, '') not ilike '%example.invalid%'
  ), capture_facts as materialized (
    select inbox.source_handle, inbox.external_id, inbox.canonical_url, inbox.channel_key, inbox.state,
      coalesce(inbox.seen_at, inbox.created_at) as captured_at, inbox.platform, source.id as source_id, source.kind as source_kind,
      coalesce(city.slug, case
        when inbox.source_handle in ('fb_chrome_bengaluru', 'wa_channel_bengaluru', 'reddit_chrome_bengaluru') then 'bengaluru'
        when inbox.source_handle in ('fb_chrome_hyderabad', 'wa_channel_hyderabad', 'reddit_chrome_hyderabad') then 'hyderabad'
        when inbox.source_handle in ('fb_chrome_mumbai', 'wa_channel_mumbai', 'reddit_chrome_mumbai') then 'mumbai'
        when inbox.source_handle in ('fb_chrome_chennai', 'wa_channel_chennai', 'reddit_chrome_chennai') then 'chennai'
        when inbox.source_handle in ('fb_chrome_delhi_ncr', 'wa_channel_delhi_ncr', 'reddit_chrome_delhi_ncr') then 'delhi_ncr'
        else 'pune' end) as city,
      jsonb_typeof(inbox.photos) = 'array' as photo_eligible,
      jsonb_typeof(inbox.photos) = 'array' and inbox.photos <> '[]'::jsonb as with_photos
    from private.chrome_push_inbox inbox
    left join private.ingest_sources source on source.handle = inbox.source_handle and source.kind = case inbox.platform
      when 'facebook' then 'chrome_push'
      when 'reddit' then case when inbox.source_handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')
        then 'chrome_push' else 'reddit_api' end
      when 'wa_channel' then 'wa_export'
    end
    left join private.cities city on city.id = source.city_id
    where inbox.platform in ('facebook', 'reddit', 'wa_channel')
      and inbox.state in ('failed', 'pending', 'processing')
      and inbox.created_at <= refreshed_at
      and coalesce(inbox.seen_at, inbox.created_at) <= refreshed_at
      and coalesce(inbox.canonical_url, '') not ilike '%example.invalid%'
      and inbox.raw_text not ilike '%[test]%' and inbox.raw_text not ilike '%example.invalid%'
  ), ingest_facts as (
    select i.seen_at as captured_at, i.stage, city.slug as city, platform.key as platform,
      coalesce(private.capture_channel_key(platform.key, i.canonical_url), capture.channel_key,
        private.capture_channel_key(platform.key, capture.canonical_url),
        case when s.kind = 'reddit_api' then lower(s.handle) end) as channel_key,
      not (private.usable_post_url(i.canonical_url) or private.usable_post_url(capture.canonical_url)) as linkless,
      -- Ingest items do not store capture photo arrays. Measure coverage where the inbox still has that telemetry.
      coalesce(capture.photo_eligible, false) as photo_eligible,
      coalesce(capture.with_photos, false) as with_photos,
      capture.state as capture_state, request.state as review_state, request.reason as review_reason, request.listing_id,
      coalesce(published.state = 'published' and published.expires_at > refreshed_at, false) as live_now,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
    cross join lateral (select case
      when s.kind = 'chrome_push' and private.curation_platform(i.canonical_url, s.kind, s.handle) = 'facebook' then 'facebook'
      when s.kind = 'reddit_api'
        or (s.kind = 'chrome_push' and s.handle in ('reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr')) then 'reddit'
      when s.kind = 'wa_export' and (s.handle ~ '^wa_channel($|_)'
        or private.capture_channel_key('wa_channel', i.canonical_url) is not null) then 'wa_channel'
    end as key) platform
    left join lateral (
      select c.channel_key, c.canonical_url, c.state, jsonb_typeof(c.photos) = 'array' as photo_eligible,
        jsonb_typeof(c.photos) = 'array' and c.photos <> '[]'::jsonb as with_photos
      from private.chrome_push_inbox c
      where c.source_handle = s.handle and c.platform = platform.key
        and (c.external_id = i.external_id or (c.platform = 'facebook' and c.canonical_url = i.canonical_url))
        and c.created_at <= refreshed_at
        and coalesce(c.canonical_url, '') not ilike '%example.invalid%'
        and c.raw_text not ilike '%[test]%' and c.raw_text not ilike '%example.invalid%'
      order by (c.external_id = i.external_id) desc, c.created_at, c.id limit 1
    ) capture on true
    left join lateral (
      select r.state, r.reason, r.listing_id, r.flags, r.preview
      from private.share_requests r
      where r.id = i.share_request_id or r.ingest_item_id = i.id
      order by (r.id is not distinct from i.share_request_id) desc limit 1
    ) request on true
    left join listing_facts published on published.id = request.listing_id
    where platform.key is not null
      and (request.listing_id is null or published.id is not null)
      and i.seen_at <= refreshed_at
      and coalesce(i.canonical_url, '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'source_url', '') not ilike '%example.invalid%'
      and coalesce(request.preview->>'title', i.extraction->>'title', '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%[test]%'
      and coalesce(i.raw_text, '') not ilike '%example.invalid%'
  ), ingest_outcomes as (
    -- Keep this outcome CASE in sync with the curation analytics rollup.
    select *, coalesce(listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published', false) as explore,
      case
      when listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published' then null
      when stage = 'failed' or capture_state = 'failed' then 'failed'
      when review_reason = 'source_link_hold_expired'
        or (review_state = 'held' and captured_at + interval '7 days' <= refreshed_at) then 'source_link_hold_expired'
      when review_state = 'dismissed' then 'dismissed'
      when review_state = 'held' then 'awaiting_source_link'
      when review_state in ('pending', 'needs_changes') or stage in ('queued', 'fetched') then
        case when stage = 'queued' and publish_deadline <= refreshed_at
            and (review_state is null or (review_state = 'pending' and flags <@ array['broker', 'date_estimated', 'rent_on_request']))
            then 'expired_before_publish'
          when 'source_link_missing' = any(flags) then 'source_link_missing'
          when cardinality(flags) > 0 or review_state = 'needs_changes' then 'flagged'
          else 'pending' end
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent') then stage
      when stage = 'extracted' and 'source_link_missing' = any(flags) then 'source_link_missing'
      when stage = 'extracted' then 'incomplete'
      when stage = 'withdrawn' and publish_deadline <= refreshed_at then 'expired_before_publish'
    end as reason
    from ingest_facts
  ), posts as (
    select captured_at, platform, channel_key, city, linkless, photo_eligible, with_photos, explore, live_now, reason
    from ingest_outcomes
    union all
    select c.captured_at, c.platform,
      coalesce(c.channel_key, private.capture_channel_key(c.platform, c.canonical_url),
        case when c.platform = 'reddit' and c.source_kind = 'reddit_api' then lower(c.source_handle) end),
      c.city, not private.usable_post_url(c.canonical_url), c.photo_eligible, c.with_photos, false, false,
      case when c.state = 'failed' then 'failed' else 'processing' end
    from capture_facts c
    where not exists (
      select 1 from private.ingest_items i where i.source_id = c.source_id
        and (i.external_id = c.external_id or (c.platform = 'facebook' and i.canonical_url = c.canonical_url))
    )
  ), classified as (
    select private.kolkata_day(p.captured_at) as day, p.platform,
      coalesce(channel.alias_of, p.channel_key, '__unattributed__') as channel_key,
      p.city, p.captured_at, p.linkless, p.photo_eligible, p.with_photos, p.live_now, p.reason,
      -- Each scanned row contributes to exactly one primary outcome.
      case
        when p.explore then 'explore'
        when p.reason in ('pending', 'flagged', 'source_link_missing', 'awaiting_source_link') then 'needs_review'
        when p.reason = 'processing' then 'processing'
        when p.reason = 'failed' then 'failed'
        when p.reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'incomplete', 'dismissed',
          'expired_before_publish', 'source_link_hold_expired') then 'wasted'
        else 'other'
      end as outcome
    from posts p
    left join private.capture_channels channel on channel.platform = p.platform and channel.channel_key = p.channel_key
  ), by_reason as (
    select day, platform, channel_key, city, outcome, reason, count(*) as scanned,
      count(*) filter (where live_now) as live_now, count(*) filter (where linkless) as linkless,
      count(*) filter (where with_photos) as with_photos, count(*) filter (where photo_eligible) as photo_eligible,
      max(captured_at) as last_captured_at
    from classified group by day, platform, channel_key, city, outcome, reason
  ), daily as (
    select day, platform, channel_key, city, sum(scanned) as scanned,
      coalesce(sum(scanned) filter (where outcome = 'explore'), 0) as explore,
      sum(live_now) as live_now,
      coalesce(sum(scanned) filter (where outcome = 'needs_review'), 0) as needs_review,
      coalesce(sum(scanned) filter (where outcome = 'processing'), 0) as processing,
      coalesce(sum(scanned) filter (where outcome = 'wasted'), 0) as wasted,
      coalesce(sum(scanned) filter (where outcome = 'failed'), 0) as failed,
      coalesce(sum(scanned) filter (where outcome = 'other'), 0) as other,
      coalesce(sum(scanned) filter (where reason = 'duplicate'), 0) as duplicate,
      sum(linkless) as linkless, sum(with_photos) as with_photos, sum(photo_eligible) as photo_eligible,
      max(last_captured_at) as last_captured_at,
      coalesce(jsonb_object_agg(coalesce(reason, ''), scanned) filter (where outcome = 'wasted'), '{}'::jsonb) as waste_reasons
    from by_reason group by day, platform, channel_key, city
  ), channels as (
    select distinct daily.platform, daily.channel_key, channel.label
    from daily left join private.capture_channels channel using (platform, channel_key)
  )
  insert into private.channel_roi_snapshot (singleton, generated_at, payload)
  select true, refreshed_at, jsonb_build_object(
    'channels', coalesce((select jsonb_agg(to_jsonb(channels) order by platform, channel_key) from channels), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(daily) order by day, platform, channel_key, city) from daily), '[]'::jsonb)
  )
  on conflict (singleton) do update set generated_at = excluded.generated_at, payload = excluded.payload;
end
$$;

-- Move older failures outside the rolling rebuild window into their own metric as well.
with moved as (
  delete from private.analytics_daily where metric = 'wasted' and reason = 'failed'
  returning day, source, city, reason, value
)
insert into private.analytics_daily as daily (day, metric, source, city, reason, value)
select day, 'failed', source, city, reason, value from moved
on conflict (day, metric, source, city, reason) do update set value = daily.value + excluded.value;

select private.refresh_analytics();
select private.refresh_channel_roi();
