select extensions.similarity('a', 'b');

-- Representative OpenStreetMap locality points, in longitude/latitude order.
insert into private.localities (city_id, name, aliases, representative_point)
select city.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities city cross join (values
  ('Nesapakkam', '{}'::text[], 80.18731, 13.03362), -- OSM node 290747272
  ('Manimangalam', '{}', 80.04125, 12.91683), -- OSM node 340356305
  ('Mandaveli', '{}', 80.26279, 13.02585), -- OSM node 247677647
  ('Puzhuthivakkam', '{}', 80.20626, 12.96914), -- OSM node 280518793
  ('Kellys', '{}', 80.24333, 13.08282) -- OSM node 384508835
) as v(name, aliases, lng, lat)
where city.slug = 'chennai'
on conflict (city_id, name) do nothing;

update private.localities locality
set aliases = locality.aliases || v.alias
from private.cities city, (values
  ('Semmencherry', 'Semmencheri'),
  ('Thiruvanmiyur', 'Thiruvanmayur')
) as v(name, alias)
where locality.city_id = city.id and city.slug = 'chennai' and locality.name = v.name
  and not (v.alias = any(locality.aliases));

create or replace function private.ingest_fuzzy_gender(p_text text)
returns text language sql immutable strict set search_path = '' as $$
  with words(male, female) as (values ('(?:male|mens?|boys?|gents?)', '(?:female|womens?|girls?|ladies|lady)')),
  patterns(prefix, suffix) as (values ('\m(?:only for |for |only )', '(?: s)? (?:only|pg|hostel)\M'))
  select case
    when p_text ~ ('\m(?:unisex|co ed)\M|\m(?:no|not)(?: for)? (?:' || male || '|' || female || ')\M'
      || '|\m(?:' || male || '|' || female || ') (?:not allowed|not accepted)\M') then null
    when p_text !~ ('\m' || female || '\M')
      and p_text ~ (prefix || male || '\M|\m' || male || suffix) then 'male'
    when p_text !~ ('\m' || male || '\M')
      and p_text ~ (prefix || female || '\M|\m' || female || suffix) then 'female'
  end
  from words cross join patterns
$$;

create or replace function private.ingest_fuzzy_rents(p_text text)
returns integer[] language sql immutable strict set search_path = '' as $$
  -- The deployed callers send normText, where "₹23,000" becomes "23 000" and "13.5k" becomes "13 5k".
  with patterns(grouped, thousands, labelled) as (values (
    '[1-9][0-9]{0,2}(?:[ ,][0-9]{2})?[ ,][0-9]{3}',
    '[1-9][0-9]{0,2}(?:[. ][0-9]{1,2})?[ ]?(?:k|thousand)',
    '(?:rent(?: is)?[ :.-]*(?:rs|inr|₹)?|rs|inr|₹)[ :.-]*'
  )), tokens as (
    select m[1] as amount, m[2] is not null as is_labelled
    from patterns
    cross join lateral regexp_matches(
      regexp_replace(p_text, '\m(?:deposit|maintenance|brokerage|advance|security|registration fee)(?: is)?[ :.-]*(?:(?:rs|inr|₹)[ .]*)?(?:'
        || thousands || '|' || grouped || '|[0-9]+)\M', ' ', 'g'),
      '(?<![[:alnum:]])((?:(' || labelled || ')(?:' || thousands || '|' || grouped || '|[0-9]{4,6})'
        || '|' || thousands || '|' || grouped || '|[0-9]{4,5}))(?![[:alnum:]])', 'g') as m
  ), amounts as (
    select is_labelled, case
      when amount ~ '(?:k|thousand)$' then
        replace(substring(amount from '[0-9]+(?:[. ][0-9]{1,2})?'), ' ', '.')::numeric * 1000
      else regexp_replace(amount, '[^0-9]', '', 'g')::numeric
    end as rupees
    from tokens
  )
  select array_agg(distinct rupees::integer)
  from amounts
  where rupees between 1000 and 500000 and (is_labelled or rupees not between 1900 and 2099)
$$;

create or replace function private.ingest_fuzzy_locality(p_text text, p_city_id uuid)
returns uuid language sql stable strict set search_path = '' as $$
  -- Choose the first locality mention, preferring the more specific label at the same position.
  -- Equally ranked mentions shared by several locality rows are ambiguous.
  with mentions as (
    select locality.id, strpos(' ' || p_text || ' ', ' ' || label.normalized || ' ') as pos,
      length(label.normalized) as specificity
    from private.localities locality
    cross join lateral unnest(locality.aliases || locality.name) as names(name)
    cross join lateral (values (btrim(regexp_replace(lower(names.name), '[^[:alnum:]]+', ' ', 'g')))) label(normalized)
    where locality.city_id = p_city_id and length(label.normalized) >= 3
  )
  select (array_agg(distinct id))[1]
  from (select id from mentions where pos > 0 order by pos, specificity desc fetch first 1 row with ties) best
  having count(distinct id) = 1
$$;

revoke all on function private.ingest_fuzzy_gender(text), private.ingest_fuzzy_rents(text),
  private.ingest_fuzzy_locality(text, uuid) from public;
grant execute on function private.ingest_fuzzy_gender(text), private.ingest_fuzzy_rents(text),
  private.ingest_fuzzy_locality(text, uuid) to gjh_ingest_writer;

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
  candidate record;
  input_ready boolean := false;
  input_text text;
  input_gender text;
  input_rents integer[];
  input_city uuid;
  input_locality uuid;
  candidate_text text;
  candidate_gender text;
  candidate_rents integer[];
  candidate_city uuid;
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
    -- Keep the indexed trigram search independent of post classification. Only inspect candidates
    -- that pass it, starting with the best, and stop at the first compatible one.
    for candidate in
      select i.id, i.norm_text, i.source_id from private.ingest_items i
      where i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
        and i.norm_text operator(extensions.%) p_norm_text
      order by extensions.similarity(i.norm_text, p_norm_text) desc, i.seen_at, i.id
    loop
      if not input_ready then
        input_text := btrim(regexp_replace(lower(p_norm_text), '[^[:alnum:]]+', ' ', 'g'));
        input_gender := private.ingest_fuzzy_gender(input_text);
        input_rents := private.ingest_fuzzy_rents(lower(p_norm_text));
        select s.city_id into input_city from private.ingest_sources s where s.id = p_source_id;
        input_locality := private.ingest_fuzzy_locality(input_text, input_city);
        input_ready := true;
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
      if input_locality <> private.ingest_fuzzy_locality(candidate_text, candidate_city) then continue; end if;

      existing_id := candidate.id;
      reason := 'similar_text';
      exit;
    end loop;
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
