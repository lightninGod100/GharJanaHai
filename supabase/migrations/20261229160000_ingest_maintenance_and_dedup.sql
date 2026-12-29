drop index if exists private.ingest_items_norm_text_trgm;
drop index if exists private.chrome_push_inbox_source_external_idx;
drop index if exists private.listings_published_locality_idx;

create index if not exists ingest_items_purge_pending_idx
  on private.ingest_items (purge_after) where raw_text is not null;
create index if not exists share_requests_held_link_idx
  on private.share_requests (ingest_item_id) where state = 'held' and reason = 'source_link_missing';
create index if not exists ingest_text_fingerprints_trgm_seen_idx
  on private.ingest_text_fingerprints (trgm_n, seen_at desc);

alter function public.ingest_purge_expired() owner to postgres;

-- The entry points already run as gjh_ingest_writer. Keep its RLS visibility for this helper.
CREATE OR REPLACE FUNCTION private.ingest_check_item_excluding(p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text, p_phone_hashes text[], p_exclude uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  existing_id uuid;
  reason text;
  url_key text := lower(rtrim(p_canonical_url, '/'));
  recent timestamptz := now() - interval '21 days';
  phone_clusters integer;
  vacancy_ids uuid[];
  q_n integer;
  q_sig bit(1024);
  heal jsonb;
  candidate record;
  input_ready boolean := false;
  input_text text;
  input_gender text;
  input_rents integer[];
  input_single_rent boolean;
  headline_bhk_pattern constant text := '\m([1-5])\s*(rk|bhk)\M';
  input_headline_bhk text[];
  input_city uuid;
  input_locality uuid;
  input_label_ids uuid[];
  input_labels text[];
  candidate_text text;
  candidate_gender text;
  candidate_rents integer[];
  candidate_city uuid;
  candidate_locality uuid;
  telegram_city uuid;
begin
  <<match_item>>
  begin
    select i.id into existing_id from private.ingest_items i
      where i.source_id = p_source_id and i.external_id = p_external_id
        and (i.stage <> 'failed' or i.run_id is not null) and i.id is distinct from p_exclude;
    if found then
      reason := 'external_id';
      exit match_item;
    end if;

    -- A channel URL without a post ID is shared by distinct posts.
    if url_key is not null
      and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
      select i.id into existing_id from private.ingest_items i
        where i.canonical_url is not null and i.stage <> 'failed' and lower(rtrim(i.canonical_url, '/')) = url_key
          and i.id is distinct from p_exclude
          and (p_exclude is null or i.stage <> 'duplicate')
          and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
        order by i.seen_at, i.id limit 1;
      if not found then
        vacancy_ids := array(
          select cp.listing_id from private.contact_paths cp
          where cp.source_url is not null and lower(rtrim(cp.source_url, '/')) = url_key
        );
        select v.id into existing_id from private.visible_vacancies v
          where v.id = any(vacancy_ids) and lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
      end if;
      if found then
        reason := 'canonical_url';
        exit match_item;
      end if;
    end if;

    if p_text_hash is not null or length(p_norm_text) >= 40 then
      -- A city-scoped Telegram channel should not lose a post to a different city's text fingerprint.
      select s.city_id into telegram_city
        from private.ingest_sources s join private.cities c on c.id = s.city_id
        where s.id = p_source_id and s.kind = 'tg_channel' and c.slug <> 'pune';
    end if;

    if p_text_hash is not null then
      select i.id into existing_id from private.ingest_items i
        where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
          and i.id is distinct from p_exclude
          and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
          and (i.stage = 'extracted' and 'locality_unmatched' = any(i.flags)) is not true
          and (telegram_city is null or exists (
            select 1 from private.ingest_sources s where s.id = i.source_id and s.city_id = telegram_city
          ))
          and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
            and i.canonical_url is null and 'source_link_missing' = any(i.flags)
            and i.seen_at <= now() - interval '7 days' and exists (
              select 1 from private.share_requests expired
              where expired.id = i.share_request_id and (expired.state = 'held'
                or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
            ))
        order by i.seen_at, i.id limit 1;
      if found then
        reason := 'text_hash';
        exit match_item;
      end if;
    end if;

    if length(p_norm_text) >= 40 then
      select s.n, s.sig into q_n, q_sig from private.ingest_trgm_sig(p_norm_text) s;
      -- The size and parity distance bounds filter candidates before exact trigram similarity.
      for candidate in
        with near as materialized (
          select f.item_id from private.ingest_text_fingerprints f
          where f.seen_at >= recent
            and f.trgm_n between floor(q_n * 0.85)::integer - 1 and ceil(q_n / 0.85)::integer + 1
            and bit_count(f.sig # q_sig) <= ceil((f.trgm_n + q_n) * 0.15 / 1.85)::integer + 1
        )
        select i.id, i.norm_text, i.source_id,
          (i.stage = 'queued' and 'multi_listing' = any(i.flags)) as queued_multi_listing
        from near join private.ingest_items i on i.id = near.item_id
        where i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
          and i.id is distinct from p_exclude
          and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
          and (i.stage = 'extracted' and 'locality_unmatched' = any(i.flags)) is not true
          and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
            and i.canonical_url is null and 'source_link_missing' = any(i.flags)
            and i.seen_at <= now() - interval '7 days' and exists (
              select 1 from private.share_requests expired
              where expired.id = i.share_request_id and (expired.state = 'held'
                or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
            ))
          and extensions.similarity(i.norm_text, p_norm_text) >= 0.85::real
          and (telegram_city is null or exists (
            select 1 from private.ingest_sources s where s.id = i.source_id and s.city_id = telegram_city
          ))
        order by extensions.similarity(i.norm_text, p_norm_text) desc, i.seen_at, i.id
      loop
        if not input_ready then
          input_text := btrim(regexp_replace(lower(p_norm_text), '[^[:alnum:]]+', ' ', 'g'));
          input_gender := private.ingest_fuzzy_gender(input_text);
          input_rents := private.ingest_fuzzy_rents(lower(p_norm_text));
          input_headline_bhk := regexp_match(lower(left(p_norm_text, 80)), headline_bhk_pattern);
          select s.city_id into input_city from private.ingest_sources s where s.id = p_source_id;
          select labels.ids, labels.names into input_label_ids, input_labels
            from private.ingest_fuzzy_locality_labels(input_city) labels;
          input_locality := private.ingest_fuzzy_locality(input_text, input_label_ids, input_labels);
          input_ready := true;
        end if;

        -- A single-rent capture can supersede an unpublished multi-listing.
        if candidate.queued_multi_listing then
          if input_single_rent is null then
            input_single_rent := cardinality(input_rents) is not distinct from 1;
            if cardinality(input_rents) > 1 then
              -- Normalize explicit maid charges to a non-rent label the parser already skips.
              input_single_rent := cardinality(private.ingest_fuzzy_rents(regexp_replace(
                lower(p_norm_text),
                '\mmaid\s+(?:charges?|fees?|costs?)(?:\s+is)?(?:\s+(?:approximately|around|about))?\s+',
                'maintenance ', 'g'
              ))) is not distinct from 1;
            end if;
          end if;
          if input_single_rent then continue; end if;
        end if;

        -- Only conflicting headline tokens provide evidence of different unit types.
        if input_headline_bhk <> regexp_match(lower(left(candidate.norm_text, 80)), headline_bhk_pattern)
          then continue;
        end if;

        candidate_text := btrim(regexp_replace(lower(candidate.norm_text), '[^[:alnum:]]+', ' ', 'g'));
        candidate_gender := private.ingest_fuzzy_gender(candidate_text);
        if input_gender <> candidate_gender then continue; end if;

        candidate_rents := private.ingest_fuzzy_rents(lower(candidate.norm_text));
        -- An overlapping rent or missing evidence on either side leaves the candidate eligible.
        if not (input_rents && candidate_rents) then continue; end if;

        candidate_city := input_city;
        if candidate.source_id is distinct from p_source_id then
          select s.city_id into candidate_city from private.ingest_sources s where s.id = candidate.source_id;
        end if;
        if candidate_city is not distinct from input_city then
          candidate_locality := private.ingest_fuzzy_locality(candidate_text, input_label_ids, input_labels);
        else
          candidate_locality := private.ingest_fuzzy_locality(candidate_text, candidate_city);
        end if;
        if input_locality <> candidate_locality then continue; end if;

        existing_id := candidate.id;
        reason := 'similar_text';
        exit;
      end loop;
    end if;
  end match_item;

  if coalesce(cardinality(p_phone_hashes), 0) = 0 then
    phone_clusters := 0;
  else
    select count(*) into phone_clusters
    from private.ingest_clusters c
    join (
      select id from private.ingest_clusters where primary_phone_hash = any(p_phone_hashes)
      union
      select cluster_id from private.ingest_items where phone_hashes && p_phone_hashes and cluster_id is not null
    ) matches on matches.id = c.id
    where c.last_posted_at >= now() - interval '30 days';
  end if;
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
        or (request.state = 'held' and i.seen_at > now() - interval '7 days'));
    -- Only inspect contact paths when the match is actually eligible for link repair.
    if heal is not null then
      if exists (
        select 1 from private.ingest_items linked
        where linked.canonical_url is not null and lower(rtrim(linked.canonical_url, '/')) = url_key
      ) or exists (
        select 1 from private.visible_vacancies linked
        where lower(rtrim(linked.source_url, '/')) = url_key
          and linked.id in (
            select cp.listing_id from private.contact_paths cp
            where cp.source_url is not null and lower(rtrim(cp.source_url, '/')) = url_key
          )
      ) then
        heal := null;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'duplicate', reason is not null, 'reason', reason, 'existing_id', existing_id, 'phone_clusters_30d', phone_clusters, 'link_heal', heal
  );
end
$function$;

alter function private.ingest_check_item_excluding(uuid, text, text, text, text, text[], uuid) owner to postgres;
revoke all on function private.ingest_check_item_excluding(uuid, text, text, text, text, text[], uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.ingest_check_item_excluding(uuid, text, text, text, text, text[], uuid)
  to gjh_ingest_writer;
