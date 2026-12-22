create or replace function public.enqueue_chrome_push_batch(p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  inserted int;
begin
  insert into private.chrome_push_inbox (source_handle, platform, external_id, canonical_url, posted_at, raw_text, photos, seen_at, sort, date_source)
  select distinct on (item.source_handle, item.external_id) item.source_handle, item.platform, item.external_id, item.canonical_url, item.posted_at,
    item.raw_text, coalesce(item.photos, '[]'::jsonb), item.seen_at, item.sort, item.date_source
  from rows from (jsonb_to_recordset(p_items) as (
    source_handle text, platform text, external_id text, canonical_url text,
    posted_at timestamptz, raw_text text, photos jsonb, seen_at timestamptz, sort text, date_source text
  )) with ordinality as item
  order by item.source_handle, item.external_id,
    (item.platform = 'facebook' and private.usable_post_url(item.canonical_url)) desc, item.ordinality
  -- Give the upgraded payload a new identity so an older claim cannot retire it.
  on conflict (source_handle, external_id) do update
  set id = gen_random_uuid(), canonical_url = excluded.canonical_url,
    posted_at = coalesce(excluded.posted_at, chrome_push_inbox.posted_at),
    raw_text = case when length(excluded.raw_text) >= length(chrome_push_inbox.raw_text)
      then excluded.raw_text else chrome_push_inbox.raw_text end,
    photos = case when excluded.photos <> '[]'::jsonb then excluded.photos else chrome_push_inbox.photos end,
    seen_at = coalesce(excluded.seen_at, chrome_push_inbox.seen_at),
    sort = coalesce(excluded.sort, chrome_push_inbox.sort),
    date_source = coalesce(excluded.date_source, chrome_push_inbox.date_source),
    state = 'pending', attempts = 0, last_error = null, processed_at = null, claimed_at = null, created_at = now()
  where chrome_push_inbox.platform = 'facebook' and excluded.platform = 'facebook'
    and nullif(btrim(chrome_push_inbox.canonical_url), '') is null
    and private.usable_post_url(excluded.canonical_url);
  get diagnostics inserted = row_count;
  return jsonb_build_object('enqueued', inserted, 'duplicate', jsonb_array_length(p_items) - inserted);
end
$$;

grant select (state, flags, preview) on private.share_requests to gjh_ingest_writer;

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
  if reason in ('external_id', 'text_hash', 'similar_text') and private.usable_post_url(p_canonical_url)
    and url_key ~ '^https://(www[.])?facebook[.]com/' then
    select jsonb_build_object('id', i.id, 'stage', i.stage, 'text', i.raw_text,
      'flags', array_remove(i.flags || coalesce(request.flags, '{}'::text[]), 'source_link_missing'),
      'needs_rent_check', not ('source_link_missing' = any(i.flags)),
      'rent', (select charge->'amount_inr' from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type' = 'rent' and charge->>'state' = 'amount' limit 1))
    into heal
    from private.ingest_items i
    join private.ingest_sources source on source.id = i.source_id and source.kind = 'chrome_push'
      and source.handle = 'fb_chrome_pune'
    left join private.share_requests request on request.id = i.share_request_id
    where i.id = existing_id and i.source_id = p_source_id and i.run_id is null
      and i.stage in ('queued', 'extracted') and nullif(btrim(i.canonical_url), '') is null
      and (i.stage = 'extracted' or request.state = 'pending')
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
  duplicate_check jsonb;
  chrome_link_heal boolean := coalesce((p_item->>'chrome_link_heal')::boolean, false);
begin
  if run is not null then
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

-- Use the same publication gates for healed captures. Only their queue-entry age is exempt.
create function private.publish_screened_ingest(
  p_item uuid, p_rechecked_date timestamptz, p_chrome_link_healed boolean
)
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
      (source.kind = 'chrome_push' and source.handle = 'fb_chrome_pune')
      or (source.kind = 'wa_export' and source.handle = 'wa_channel_pune')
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

revoke all on function private.publish_screened_ingest(uuid,timestamptz,boolean) from public, anon, authenticated, service_role;

create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language sql security definer set search_path = '' as $$
  select private.publish_screened_ingest(p_item,p_rechecked_date,false);
$$;

create function public.ingest_heal_chrome_link(p_item jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target uuid := (p_item->>'existing_id')::uuid;
  source uuid := (p_item->>'source_id')::uuid;
  external_key text := p_item->>'external_id';
  url text := p_item->>'canonical_url';
  content_hash text := p_item->>'text_hash';
  moderation_flag text := p_item->>'moderation_flag';
  permitted_flags constant text[] := array['broker', 'date_estimated', 'rent_on_request'];
  item private.ingest_items;
  request private.share_requests;
  duplicate_check jsonb;
  result jsonb;
  ready boolean;
begin
  if external_key is null or not private.usable_post_url(url)
    or url !~* '^https://(www[.])?facebook[.]com/' then
    return jsonb_build_object('stage', 'duplicate');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(url, '/')), 93412));
  if content_hash is not null then perform pg_advisory_xact_lock(hashtextextended(content_hash, 93413)); end if;
  perform pg_advisory_xact_lock(hashtextextended(source::text || ':' || external_key, 93415));
  select * into item from private.ingest_items where id = target for update;
  if not found or item.source_id <> source or nullif(btrim(item.canonical_url), '') is not null then
    return jsonb_build_object('stage', 'duplicate');
  end if;

  duplicate_check := public.ingest_check_item(source, external_key, url, content_hash, p_item->>'norm_text', '{}');
  if (duplicate_check->'link_heal'->>'id')::uuid is distinct from target then
    return jsonb_build_object('stage', 'duplicate');
  end if;
  if item.stage = 'queued' then
    select * into request from private.share_requests where id = item.share_request_id
      and ingest_item_id = target and state = 'pending' for update;
    if not found then return jsonb_build_object('stage', 'duplicate'); end if;
    request.flags := array_remove(request.flags, 'source_link_missing');
  end if;

  item.flags := array_remove(item.flags, 'source_link_missing');
  if moderation_flag is not null then
    if not (moderation_flag = any(item.flags)) then item.flags := array_append(item.flags, moderation_flag); end if;
    if item.stage = 'queued' and not (moderation_flag = any(request.flags)) then
      request.flags := array_append(request.flags, moderation_flag);
    end if;
  end if;
  ready := item.stage = 'queued' and coalesce((p_item->>'would_auto_publish')::boolean, false)
    and item.flags <@ permitted_flags and request.flags <@ permitted_flags;

  update private.ingest_items set canonical_url = url, flags = item.flags, would_auto_publish = ready
  where id = target;
  -- Keep the original identity if the recovered key is already taken.
  if item.external_id <> external_key then
    begin
      update private.ingest_items set external_id = external_key where id = target;
    exception when unique_violation then
      null;
    end;
  end if;
  if item.stage = 'queued' then
    update private.share_requests
    set preview = jsonb_set(preview, '{source_url}', to_jsonb(url)), flags = request.flags
    where id = request.id;
    if ready then
      -- A fresh screen may publish the same dated post without rewriting its age or queue creation time.
      result := private.publish_screened_ingest(target, null, true);
      if result->>'state' = 'approved' then
        return jsonb_build_object('stage', 'published', 'listing_id', result->>'listing_id');
      end if;
    end if;
  end if;
  return jsonb_build_object('stage', item.stage);
end
$$;

revoke all on function public.ingest_heal_chrome_link(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.ingest_heal_chrome_link(jsonb) to service_role;
