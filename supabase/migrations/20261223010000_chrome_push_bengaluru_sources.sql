-- Enable Bengaluru Facebook Chrome-push and WhatsApp channel capture sources.
insert into private.ingest_sources (city_id, kind, handle, label, enabled, cadence_minutes)
select id, 'chrome_push', 'fb_chrome_bengaluru', 'Facebook groups (Bengaluru)', false, 1440
from private.cities where slug = 'bengaluru'
on conflict (kind, handle) do nothing;

insert into private.ingest_sources (city_id, kind, handle, label, enabled, cadence_minutes)
select id, 'wa_export', 'wa_channel_bengaluru', 'Channel sync (Bengaluru)', false, 1440
from private.cities where slug = 'bengaluru'
on conflict (kind, handle) do nothing;

create or replace function public.ingest_chrome_source(p_handle text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from private.ingest_sources
  where handle = p_handle and (
    (kind = 'chrome_push' and handle in ('fb_chrome_pune', 'fb_chrome_bengaluru'))
    or (kind = 'wa_export' and handle in ('wa_channel_pune', 'wa_channel_bengaluru'))
    or (kind = 'reddit_api' and handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
  );
$$;

drop policy if exists ingest_create_queue_entry on private.share_requests;
create policy ingest_create_queue_entry on private.share_requests for insert to gjh_ingest_writer with check (
  ingest_item_id is not null and input_kind = 'paste' and private.is_curator(owner_id)
  and ((state = 'pending' and reason is null and reviewed_at is null) or (
    ((state = 'held' and reason = 'source_link_missing' and reviewed_at is null)
      or (state = 'dismissed' and reason = 'source_link_hold_expired' and reviewed_at is not null))
    and 'source_link_missing' = any(flags)
    and exists (select 1 from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
      where i.id = ingest_item_id and i.canonical_url is null and i.run_id is null
        and s.kind = 'chrome_push' and s.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru'))
  ))
);

create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz,p_chrome_link_healed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or not (item.flags <@ array['broker','date_estimated','rent_on_request'])
    or item.share_request_id is null
    or (p_rechecked_date is null and not item.would_auto_publish)
    or (item.posted_at is null and (p_rechecked_date is not null
      or not ('date_estimated' = any(item.flags)) or item.seen_at is null
      or item.seen_at > now() or item.seen_at < now() - interval '7 days'))
    or (item.posted_at is not null and (item.posted_at > now() or item.posted_at < now() - interval '29 days'))
    or (p_rechecked_date is not null and (p_rechecked_date > now() or p_rechecked_date < now() - interval '29 days'
      or private.kolkata_day(p_rechecked_date) <> private.kolkata_day(item.posted_at)))
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.paused_reason is null
    and (source.enabled or (item.run_id is null and p_rechecked_date is null and (
      (source.kind = 'chrome_push' and source.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru'))
      or (source.kind = 'wa_export' and source.handle in ('wa_channel_pune', 'wa_channel_bengaluru'))
      or (source.kind = 'reddit_api' and source.handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
    )))
    and source.kind in ('portal_search','reddit_api','tg_channel','wa_export','chrome_push');
  if not found then return null; end if;

  perform 1 from private.share_requests request where request.id=item.share_request_id
    and request.ingest_item_id=item.id and request.state='pending' and request.flags <@ array['broker','date_estimated','rent_on_request']
    and request.preview->>'source_url'=item.canonical_url
    and (p_chrome_link_healed or p_rechecked_date is not null or item.posted_at is null or request.created_at >= now() - interval '15 minutes')
    and (request.preview->>'posted_on')::date is not distinct from private.kolkata_day(item.posted_at)
    and ('rent_on_request' = any(item.flags) or exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000))
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true,
      'confirmed_on',case when item.posted_at is null then private.kolkata_day(item.seen_at) end),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;

create or replace function public.ingest_check_item(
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
  heal jsonb;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id;
  if found then reason := 'external_id'; end if;

  -- A channel URL without a post ID is shared by distinct posts.
  if reason is null and url_key is not null
    and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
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
      where i.seen_at >= recent and i.stage <> 'duplicate'
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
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
      and source.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru')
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
      if item.canonical_url is null and run is null and exists (
        select 1 from private.ingest_sources s where s.id = source
          and s.kind = 'chrome_push' and s.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru')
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
