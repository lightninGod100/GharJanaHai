-- Keep held requests outside the curator RPCs, which select pending and needs_changes explicitly.
alter table private.share_requests
  drop constraint if exists share_requests_state_check,
  add constraint share_requests_state_check
    check (state in ('private', 'pending', 'needs_changes', 'approved', 'revoked', 'dismissed', 'held'));

grant select (reason) on private.share_requests to gjh_ingest_writer;
grant insert (reason, reviewed_at) on private.share_requests to gjh_ingest_writer;
drop policy if exists ingest_create_queue_entry on private.share_requests;
create policy ingest_create_queue_entry on private.share_requests for insert to gjh_ingest_writer with check (
  ingest_item_id is not null and input_kind = 'paste' and private.is_curator(owner_id)
  and ((state = 'pending' and reason is null and reviewed_at is null) or (
    ((state = 'held' and reason = 'source_link_missing' and reviewed_at is null)
      or (state = 'dismissed' and reason = 'source_link_hold_expired' and reviewed_at is not null))
    and 'source_link_missing' = any(flags)
    and exists (select 1 from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
      where i.id = ingest_item_id and i.canonical_url is null and i.run_id is null
        and s.kind = 'chrome_push' and s.handle = 'fb_chrome_pune')
  ))
);

-- The source pause and request cleanup are separate from the Facebook hold lifecycle.
update private.ingest_sources
set enabled = false, paused_reason = 'flatmate_paused_broken_links'
where kind = 'portal_search' and handle ~* '^flatmate($|[_:-])'
  and (enabled or paused_reason is distinct from 'flatmate_paused_broken_links');

update private.share_requests r
set state = 'dismissed', reviewed_at = now(), reviewed_by = null, reason = 'flatmate_paused_broken_links'
from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
where (r.ingest_item_id = i.id or i.share_request_id = r.id) and r.state = 'pending'
  and s.kind = 'portal_search' and s.handle ~* '^flatmate($|[_:-])';

update private.share_requests r
set state = 'dismissed', reviewed_at = now(), reviewed_by = null, reason = 'nextflat_expired'
from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
where (r.ingest_item_id = i.id or i.share_request_id = r.id) and r.state = 'pending'
  and s.kind = 'portal_search' and s.handle = 'nextflat_pune'
  and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') <= now();

do $$
declare
  target uuid;
begin
  for target in
    select l.id from private.listings l
    where l.state = 'published' and l.expires_at > now() and exists (
      select 1 from private.contact_paths cp where cp.listing_id = l.id and cp.revoked_at is null
        and cp.kind = 'source_url' and (
          cp.source_url ~* '^https://(www[.])?flatmate[.]in/(flat|pg)/[a-z0-9_-]+/?([?#].*)?$'
          -- Require both a verified audit ID and the source's commercial property type.
          or (cp.source_url ~* '^https://(www[.])?magicbricks[.]com/propertyDetails/[0-9]+-Sq-ft-Commercial-(Office-Space|Shop)-FOR-Rent-'
            and l.id in (
              'e19f3f4b-b205-46e9-88d3-fdf2e9974f03', '15b53059-141f-4be0-bd27-681db07df5ea',
              '5f9f9077-7537-47e4-9b99-c943ff044126', 'a0f54f0f-11e4-45d6-bac6-3a114ebd4fb7',
              'c084868f-bff6-423d-b329-b4fcf3a5d40e', '3f44d19a-be5a-42d9-81a1-0d0eadac0a0c',
              '75cb44dc-eed9-4a37-9fbe-b9bf0def306b', '7c7f3204-ee61-466f-80c1-225130ceae5d'
            ))
        )
    ) for update of l
  loop
    perform private.hide_curated_listing(target, 'unpublished');
  end loop;
end
$$;

update private.share_requests r
set state = 'held', reason = 'source_link_missing'
from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
where i.share_request_id = r.id and r.ingest_item_id = i.id and r.state = 'pending'
  and s.kind = 'chrome_push' and s.handle = 'fb_chrome_pune' and i.run_id is null and i.stage = 'queued'
  and nullif(btrim(i.canonical_url), '') is null and nullif(btrim(r.preview->>'source_url'), '') is null
  and 'source_link_missing' = any(i.flags || r.flags)
  and i.flags || r.flags <@ array['source_link_missing','broker','date_estimated','rent_on_request'];

create or replace function private.expire_facebook_link_holds()
returns void language sql security definer set search_path = '' as $$
  update private.share_requests r
  set state = 'dismissed', reviewed_at = i.seen_at + interval '7 days',
    reviewed_by = null, reason = 'source_link_hold_expired'
  from private.ingest_items i
  where r.state = 'held' and r.reason = 'source_link_missing' and r.ingest_item_id = i.id
    and i.seen_at <= now() - interval '7 days';
$$;
revoke all on function private.expire_facebook_link_holds() from public, anon, authenticated, service_role;
select private.expire_facebook_link_holds();

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('gharjanahai-expire-fb-link-holds', '*/15 * * * *',
      'select private.expire_facebook_link_holds()');
  end if;
end
$$;

-- Recheck the previous removal signals against the current source. Keep review history until a scan succeeds.
update private.live_listing_checks
set next_check_at = least(next_check_at, now())
where reason = 'removed_candidate' and kept_at is null
  and source_url ~* '^https://((www|old|new)[.])?nobroker[.]in/';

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
      and source.handle = 'fb_chrome_pune'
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
          and s.kind = 'chrome_push' and s.handle = 'fb_chrome_pune'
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

create or replace function public.ingest_heal_chrome_link(p_item jsonb)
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
      and ingest_item_id = target
      and (state = 'pending' or (state = 'held' and item.seen_at > now() - interval '7 days'))
    for update;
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
    set preview = jsonb_set(preview, '{source_url}', to_jsonb(url)), flags = request.flags,
      state = 'pending', reason = case when request.state = 'held' then null else request.reason end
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

create or replace function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      ('removed_candidate' = any(i.flags || request.flags)) as review_removal,
      (s.kind in ('tg_channel','reddit_api') or (s.handle='nextflat_pune' and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
      (select min((charge->>'amount_inr')::integer) from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly') as rent
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    join private.share_requests request on request.id=i.share_request_id and request.ingest_item_id=i.id
    join private.ingest_runs run on run.id=i.run_id and run.source_id=i.source_id
    where s.handle=p_handle and s.enabled and s.paused_reason is null
      and i.stage='queued' and request.state='pending'
      and ((cardinality(i.flags)=0 and cardinality(request.flags)=0
        and i.posted_at between now()-interval '29 days' and now())
      or (s.handle in ('nobroker_pune','nobroker_pg_pune')
        and 'removed_candidate' = any(i.flags || request.flags)
        and i.flags || request.flags <@ array['removed_candidate','date_estimated','broker','rent_on_request']
        and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') > now()))
      and i.raw_text is not null and i.locality_id is not null and i.canonical_url=request.preview->>'source_url'
      and private.usable_post_url(i.canonical_url) and (p_after is null or i.id>p_after)
    order by i.id limit 8
  ) candidate;
$$;

-- A positive source probe can remove this single flag without approving or redating the request.
create or replace function public.ingest_clear_nobroker_removal(p_item uuid, p_source_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
begin
  select i.* into item from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
  where i.id = p_item and i.stage = 'queued' and i.canonical_url = p_source_url
    and s.enabled and s.paused_reason is null and s.handle in ('nobroker_pune','nobroker_pg_pune')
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
revoke all on function public.ingest_clear_nobroker_removal(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.ingest_clear_nobroker_removal(uuid,text) to service_role;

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
    select i.id, i.seen_at, i.stage, city.slug as city,
      private.curation_platform(i.canonical_url, s.kind, s.handle) as source,
      request.state as review_state, request.reason as review_reason, request.listing_id, request.reviewed_at, published.first_seen_at as published_at,
      i.flags || coalesce(request.flags, '{}'::text[]) as flags,
      greatest(i.seen_at, coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days')) as publish_deadline
    from private.ingest_items i
    join private.ingest_sources s on s.id = i.source_id
    join private.cities city on city.id = s.city_id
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
      when stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed') then stage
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
      and ((inbox.state = 'failed' and inbox.last_error is distinct from 'Ingest pipeline rejected the extraction') or not exists (
        select 1 from private.ingest_items i where i.source_id = source.id and i.external_id = inbox.external_id
      ))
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
      when 'dismissed' then coalesce(reviewed_at, seen_at)
      when 'source_link_hold_expired' then seen_at + interval '7 days'
      when 'expired_before_publish' then publish_deadline else seen_at end), 'wasted', source, city, reason, 1
    from ingest_outcomes where reason in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed',
      'incomplete', 'dismissed', 'expired_before_publish', 'source_link_hold_expired')
    union all
    select private.kolkata_day(coalesce(published_at, reviewed_at, seen_at)), 'ingest_published', source, city, '', 1
    from ingest_outcomes where listing_id is not null or review_state in ('approved', 'revoked') or stage = 'published'
    union all
    select private.kolkata_day(outcome_at), 'wasted', source, city, 'failed', 1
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
      from (values ('added'), ('removed'), ('wasted'), ('archived'), ('signups'), ('date_unknown_removals'))
        key(metric) left join totals t using (metric)),
    'live_now', coalesce((select value from totals where metric = 'live'), 0),
    'in_review', jsonb_build_object(
      'total', coalesce((select value from totals where metric = 'review'), 0),
      'source_link_missing', coalesce((select sum(value) from scoped_counts
        where metric = 'review' and reason = 'source_link_missing'), 0)),
    'awaiting_source_link', coalesce((select value from totals where metric = 'hold'), 0),
    'period_sessions', jsonb_build_object('7d', sessions.d7, '30d', sessions.d30, '90d', sessions.d90, 'all', sessions.all_time),
    'daily', (select jsonb_object_agg(key.metric, coalesce(series.rows, '[]'::jsonb))
      from (values ('added'), ('removed'), ('wasted'), ('archived'), ('signups'), ('traffic'), ('ingest_published'))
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
        when inbox.state = 'failed' then 'wasted'
        when inbox.state <> 'done' then null
        when request.state = 'dismissed' then 'wasted'
        when request.state = 'held' then case when item.seen_at > now() - interval '7 days' then 'held' else 'wasted' end
        when request.state in ('pending', 'needs_changes') then
          -- Match the age cutoff in the curator queue.
          case when coalesce(item.posted_at, (request.preview->>'posted_on')::date::timestamp at time zone 'Asia/Kolkata')
              < now() - interval '29 days' then 'wasted'
            else 'queued' end
        when item.stage in ('duplicate', 'skipped_prefilter', 'rejected_intent', 'failed', 'extracted')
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
        count(*) filter (where state = 'done') as done, count(*) filter (where state = 'failed') as failed,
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
