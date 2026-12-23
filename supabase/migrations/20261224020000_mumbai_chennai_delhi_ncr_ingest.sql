-- Seed verified portal URLs and the city-scoped Chrome sources for the private rollout.
with sources(slug, kind, handle, label, config, enabled, cadence_minutes, expected_daily) as (
  values
    ('mumbai', 'portal_search', 'nobroker_mumbai', 'NoBroker Mumbai Flats', jsonb_build_object(
      'url', 'https://www.nobroker.in/flats-for-rent-in-mumbai_mumbai',
      'access', 'Login required on NoBroker', 'max_pages', 10
    ), true, 360, 10),
    ('mumbai', 'portal_search', 'nobroker_pg_mumbai', 'NoBroker Mumbai PGs', jsonb_build_object(
      'url', 'https://www.nobroker.in/pg-in-mumbai_mumbai',
      'access', 'Login required on NoBroker', 'max_pages', 1,
      'urls', jsonb_build_array(
        'https://www.nobroker.in/pg-in-andheri_west_mumbai',
        'https://www.nobroker.in/pg-in-andheri_east_mumbai',
        'https://www.nobroker.in/pg-in-bandra_west_mumbai',
        'https://www.nobroker.in/pg-in-powai_mumbai',
        'https://www.nobroker.in/pg-in-goregaon_west_mumbai',
        'https://www.nobroker.in/pg-in-malad_west_mumbai',
        'https://www.nobroker.in/pg-in-lower_parel_mumbai',
        'https://www.nobroker.in/pg-in-dadar_mumbai',
        'https://www.nobroker.in/pg-in-chembur_mumbai',
        'https://www.nobroker.in/pg-in-ghatkopar_mumbai',
        'https://www.nobroker.in/pg-in-thane_west_mumbai',
        'https://www.nobroker.in/pg-in-vashi_mumbai'
      )
    ), true, 360, 20),
    ('mumbai', 'portal_search', 'magicbricks_mumbai', 'MagicBricks Mumbai Rentals', jsonb_build_object(
      'url', 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Mumbai&postedSince=1',
      'access', 'Public listing on MagicBricks', 'max_pages', 10
    ), true, 360, 20),
    ('mumbai', 'portal_search', 'nextflat_mumbai', 'NextFlat Mumbai', jsonb_build_object(
      'url', 'https://nextflat.in/flats/flats-in-mumbai',
      'access', 'Public listing on NextFlat', 'max_pages', 10
    ), true, 60, 40),
    ('chennai', 'portal_search', 'nobroker_chennai', 'NoBroker Chennai Flats', jsonb_build_object(
      'url', 'https://www.nobroker.in/flats-for-rent-in-chennai_chennai',
      'access', 'Login required on NoBroker', 'max_pages', 10
    ), true, 360, 10),
    ('chennai', 'portal_search', 'nobroker_pg_chennai', 'NoBroker Chennai PGs', jsonb_build_object(
      'url', 'https://www.nobroker.in/pg-in-chennai_chennai',
      'access', 'Login required on NoBroker', 'max_pages', 1,
      'urls', jsonb_build_array(
        'https://www.nobroker.in/pg-in-velachery_chennai',
        'https://www.nobroker.in/pg-in-adyar_chennai',
        'https://www.nobroker.in/pg-in-t_nagar_chennai',
        'https://www.nobroker.in/pg-in-sholinganallur_chennai',
        'https://www.nobroker.in/pg-in-perungudi_chennai',
        'https://www.nobroker.in/pg-in-thoraipakkam_chennai',
        'https://www.nobroker.in/pg-in-guindy_chennai',
        'https://www.nobroker.in/pg-in-porur_chennai',
        'https://www.nobroker.in/pg-in-thiruvanmiyur_chennai',
        'https://www.nobroker.in/pg-in-tambaram_chennai',
        'https://www.nobroker.in/pg-in-navalur_chennai'
      )
    ), true, 360, 20),
    ('chennai', 'portal_search', 'magicbricks_chennai', 'MagicBricks Chennai Rentals', jsonb_build_object(
      'url', 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Chennai&postedSince=1',
      'access', 'Public listing on MagicBricks', 'max_pages', 10
    ), true, 360, 20),
    ('delhi_ncr', 'portal_search', 'nobroker_delhi_ncr', 'NoBroker Delhi NCR Flats', jsonb_build_object(
      'url', 'https://www.nobroker.in/flats-for-rent-in-delhi-delhi',
      'access', 'Login required on NoBroker', 'max_pages', 2,
      'urls', jsonb_build_array(
        'https://www.nobroker.in/flats-for-rent-in-gurgaon-gurgaon',
        'https://www.nobroker.in/flats-for-rent-in-noida-noida'
      )
    ), true, 360, 10),
    ('delhi_ncr', 'portal_search', 'nobroker_pg_delhi_ncr', 'NoBroker Delhi NCR PGs', jsonb_build_object(
      'url', 'https://www.nobroker.in/pg-in-delhi-delhi',
      'access', 'Login required on NoBroker', 'max_pages', 1,
      'urls', jsonb_build_array(
        'https://www.nobroker.in/pg-in-gurgaon-gurgaon',
        'https://www.nobroker.in/pg-in-noida-noida',
        'https://www.nobroker.in/pg-in-saket-delhi',
        'https://www.nobroker.in/pg-in-hauz-khas-delhi',
        'https://www.nobroker.in/pg-in-mukherjee-nagar-delhi',
        'https://www.nobroker.in/pg-in-sushant-lok-gurgaon',
        'https://www.nobroker.in/pg-in-sohna-road-gurgaon',
        'https://www.nobroker.in/pg-in-sector-62-noida',
        'https://www.nobroker.in/pg-in-sector-15-noida'
      )
    ), true, 360, 20),
    ('delhi_ncr', 'portal_search', 'magicbricks_delhi_ncr', 'MagicBricks Delhi NCR Rentals', jsonb_build_object(
      'url', 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=New-Delhi&postedSince=1',
      'access', 'Public listing on MagicBricks', 'max_pages', 2,
      'urls', jsonb_build_array(
        'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Gurgaon&postedSince=1',
        'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Noida&postedSince=1',
        'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Faridabad&postedSince=1',
        'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Ghaziabad&postedSince=1'
      )
    ), true, 360, 20),
    ('delhi_ncr', 'portal_search', 'nextflat_delhi_ncr', 'NextFlat Delhi NCR', jsonb_build_object(
      'url', 'https://nextflat.in/flats/flats-in-gurugram',
      'access', 'Public listing on NextFlat', 'max_pages', 2,
      'urls', jsonb_build_array(
        'https://nextflat.in/flats/flats-in-noida'
      )
    ), true, 60, 40),
    ('mumbai', 'chrome_push', 'fb_chrome_mumbai', 'Facebook groups (Mumbai)', '{}'::jsonb, false, 1440, 0),
    ('mumbai', 'wa_export', 'wa_channel_mumbai', 'Channel sync (Mumbai)', '{}'::jsonb, false, 1440, 0),
    ('mumbai', 'chrome_push', 'reddit_chrome_mumbai', 'Reddit captures (Mumbai)', '{"access":"Public Reddit post"}'::jsonb, false, 1440, 0),
    ('chennai', 'chrome_push', 'fb_chrome_chennai', 'Facebook groups (Chennai)', '{}'::jsonb, false, 1440, 0),
    ('chennai', 'wa_export', 'wa_channel_chennai', 'Channel sync (Chennai)', '{}'::jsonb, false, 1440, 0),
    ('chennai', 'chrome_push', 'reddit_chrome_chennai', 'Reddit captures (Chennai)', '{"access":"Public Reddit post"}'::jsonb, false, 1440, 0),
    ('delhi_ncr', 'chrome_push', 'fb_chrome_delhi_ncr', 'Facebook groups (Delhi NCR)', '{}'::jsonb, false, 1440, 0),
    ('delhi_ncr', 'wa_export', 'wa_channel_delhi_ncr', 'Channel sync (Delhi NCR)', '{}'::jsonb, false, 1440, 0),
    ('delhi_ncr', 'chrome_push', 'reddit_chrome_delhi_ncr', 'Reddit captures (Delhi NCR)', '{"access":"Public Reddit post"}'::jsonb, false, 1440, 0)
)
insert into private.ingest_sources (city_id, kind, handle, label, config, enabled, cadence_minutes, expected_daily)
select city.id, source.kind, source.handle, source.label, source.config, source.enabled, source.cadence_minutes, source.expected_daily
from sources source
join private.cities city on city.slug = source.slug
on conflict (kind, handle) do nothing;

-- CREATE OR REPLACE preserves existing function owners and execute grants.
create or replace function public.ingest_chrome_source(p_handle text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from private.ingest_sources
  where handle = p_handle and (
    (kind = 'chrome_push' and handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr',
          'reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr'))
    or (kind = 'wa_export' and handle in ('wa_channel_pune', 'wa_channel_bengaluru', 'wa_channel_hyderabad',
          'wa_channel_mumbai', 'wa_channel_chennai', 'wa_channel_delhi_ncr'))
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
        and s.kind = 'chrome_push' and s.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr',
          'reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr'))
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
      (source.kind = 'chrome_push' and source.handle in ('fb_chrome_pune', 'fb_chrome_bengaluru', 'fb_chrome_hyderabad',
          'fb_chrome_mumbai', 'fb_chrome_chennai', 'fb_chrome_delhi_ncr',
          'reddit_chrome_pune', 'reddit_chrome_bengaluru', 'reddit_chrome_hyderabad',
          'reddit_chrome_mumbai', 'reddit_chrome_chennai', 'reddit_chrome_delhi_ncr'))
      or (source.kind = 'wa_export' and source.handle in ('wa_channel_pune', 'wa_channel_bengaluru', 'wa_channel_hyderabad',
          'wa_channel_mumbai', 'wa_channel_chennai', 'wa_channel_delhi_ncr'))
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

-- Allow a replacement Facebook permalink to recover a hold across all six cities.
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

create or replace function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      ('removed_candidate' = any(i.flags || request.flags)) as review_removal,
      (s.kind in ('tg_channel','reddit_api') or (s.handle in ('nextflat_pune', 'nextflat_bengaluru', 'nextflat_hyderabad',
        'nextflat_mumbai', 'nextflat_delhi_ncr')
        and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
      (select min((charge->>'amount_inr')::integer) from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly') as rent
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    join private.share_requests request on request.id=i.share_request_id and request.ingest_item_id=i.id
    join private.ingest_runs run on run.id=i.run_id and run.source_id=i.source_id
    where s.handle=p_handle and s.enabled and s.paused_reason is null
      and i.stage='queued' and request.state='pending'
      and ((cardinality(i.flags)=0 and cardinality(request.flags)=0
        and i.posted_at between now()-interval '29 days' and now())
      or (s.handle in ('nobroker_pune', 'nobroker_pg_pune', 'nobroker_bengaluru', 'nobroker_pg_bengaluru',
        'nobroker_hyderabad', 'nobroker_pg_hyderabad', 'nobroker_mumbai', 'nobroker_pg_mumbai',
        'nobroker_chennai', 'nobroker_pg_chennai', 'nobroker_delhi_ncr', 'nobroker_pg_delhi_ncr')
        and 'removed_candidate' = any(i.flags || request.flags)
        and i.flags || request.flags <@ array['removed_candidate','date_estimated','broker','rent_on_request']
        and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') > now()))
      and i.raw_text is not null and i.locality_id is not null and i.canonical_url=request.preview->>'source_url'
      and private.usable_post_url(i.canonical_url) and (p_after is null or i.id>p_after)
    order by i.id limit 8
  ) candidate;
$$;

create or replace function public.ingest_clear_nobroker_removal(p_item uuid, p_source_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
begin
  select i.* into item from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
  where i.id = p_item and i.stage = 'queued' and i.canonical_url = p_source_url
    and s.enabled and s.paused_reason is null and s.handle in ('nobroker_pune', 'nobroker_pg_pune', 'nobroker_bengaluru', 'nobroker_pg_bengaluru',
        'nobroker_hyderabad', 'nobroker_pg_hyderabad', 'nobroker_mumbai', 'nobroker_pg_mumbai',
        'nobroker_chennai', 'nobroker_pg_chennai', 'nobroker_delhi_ncr', 'nobroker_pg_delhi_ncr')
    and p_source_url ~* '^https://((www|old|new)[.])?nobroker[.]in/'
    and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') > now()
  for update of i;
  if not found then return false; end if;

  update private.share_requests r set flags = array_remove(r.flags, 'removed_candidate')
  where r.id = item.share_request_id and r.ingest_item_id = item.id and r.state = 'pending'
    and r.preview->>'source_url' = p_source_url and 'removed_candidate' = any(item.flags || r.flags)
    and item.flags || r.flags <@ array['removed_candidate','date_estimated','broker','rent_on_request'];
  if not found then return false; end if;

  update private.ingest_items set flags = array_remove(flags, 'removed_candidate'), source_checked_at = now()
  where id = item.id;
  return true;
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
      request.state as review_state, request.reason as review_reason, request.listing_id,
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
      select c.channel_key, c.canonical_url, jsonb_typeof(c.photos) = 'array' as photo_eligible,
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
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed') then stage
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
        when p.reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'incomplete', 'failed', 'dismissed',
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
