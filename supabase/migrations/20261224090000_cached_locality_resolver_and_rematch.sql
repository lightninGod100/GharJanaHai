create or replace function private.ingest_normalize_place(p_place text)
returns text language sql immutable strict set search_path = '' as $$
  select btrim(regexp_replace(lower(normalize(p_place, NFKC)), '[^[:alnum:]]+', ' ', 'g'));
$$;

with aliases(city, locality, alias) as (values
  ('mumbai', 'Kandivali East', 'Kandiwali East'),
  ('chennai', 'T Nagar', 'tnagar'),
  ('pune', 'Shukrawar Peth', 'Shukrwar Peth'),
  ('pune', 'Hadapsar', 'Hadpsar')
)
update private.localities l set aliases = array_append(l.aliases, a.alias)
from aliases a join private.cities c on c.slug = a.city
where l.city_id = c.id and l.name = a.locality and not (a.alias = any(l.aliases))
  and not exists (
    select 1 from private.localities other
    cross join lateral unnest(array_prepend(other.name, other.aliases)) label
    where other.id <> l.id
      and private.ingest_normalize_place(label) = private.ingest_normalize_place(a.alias)
  );

create table if not exists private.locality_resolution_cache (
  city_id uuid not null references private.cities(id),
  norm_place text not null,
  locality_id uuid references private.localities(id) on delete cascade,
  point extensions.geometry(Point, 4326),
  source text not null check (source in ('society', 'metro', 'hub', 'geoapify', 'miss')),
  hit_count int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (city_id, norm_place),
  check ((source = 'miss' and locality_id is null and point is null and expires_at is not null)
    or (source <> 'miss' and locality_id is not null and point is not null and expires_at is null))
);

alter table private.locality_resolution_cache enable row level security;
revoke all on private.locality_resolution_cache from public, anon, authenticated, service_role;

create or replace function private.ingest_resolution_result(p_row private.locality_resolution_cache)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'status', case when p_row.locality_id is null then 'miss' else 'hit' end,
    'locality_id', p_row.locality_id, 'locality_name', (select name from private.localities where id = p_row.locality_id),
    'lng', extensions.st_x(p_row.point), 'lat', extensions.st_y(p_row.point), 'source', p_row.source
  );
$$;

create or replace function private.ingest_snap_locality(p_city uuid, p_point extensions.geometry)
returns uuid language sql stable set search_path = '' as $$
  select l.id from private.localities l
  where l.city_id = p_city
    and extensions.st_dwithin(l.representative_point::extensions.geography, p_point::extensions.geography, 3000)
  order by extensions.st_distance(l.representative_point::extensions.geography, p_point::extensions.geography), l.id
  limit 1;
$$;

create or replace function private.ingest_store_locality_resolution(
  p_city uuid, p_place text, p_locality uuid, p_point extensions.geometry, p_source text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  cached private.locality_resolution_cache;
begin
  insert into private.locality_resolution_cache as cache (city_id, norm_place, locality_id, point, source, expires_at)
  values (p_city, p_place, p_locality, p_point, p_source, case when p_locality is null then now() + interval '30 days' end)
  on conflict (city_id, norm_place) do update set
    locality_id = excluded.locality_id, point = excluded.point, source = excluded.source,
    hit_count = cache.hit_count + 1, updated_at = now(), expires_at = excluded.expires_at
  where cache.locality_id is null and (excluded.locality_id is not null or cache.expires_at <= now())
  returning * into cached;
  if not found then
    update private.locality_resolution_cache set hit_count = hit_count + 1, updated_at = now()
    where city_id = p_city and norm_place = p_place returning * into strict cached;
  end if;
  return private.ingest_resolution_result(cached);
end;
$$;

create or replace function private.ingest_resolve_place_fallback(p_city_slug text, p_place text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  city private.cities;
  place text := private.ingest_normalize_place(p_place);
  society_name text;
  cached private.locality_resolution_cache;
  matched record;
begin
  select * into city from private.cities where slug = p_city_slug;
  if not found or length(place) not between 3 and 200 or place is null then
    return jsonb_build_object('status', 'miss');
  end if;

  update private.locality_resolution_cache set hit_count = hit_count + 1, updated_at = now()
  where city_id = city.id and norm_place = place and (expires_at is null or expires_at > now())
  returning * into cached;
  if found then return private.ingest_resolution_result(cached); end if;

  -- The existing society catalog stores both normalized names and verified points.
  society_name := btrim(regexp_replace(regexp_replace(
    regexp_replace(place, '\mphase (?:[0-9]+|[ivx]+|[a-z])\M', '', 'g'),
    '\m(?:societ(?:y|ies)|chs|co ?op(?:erative)?|apartments?|residenc(?:y|ies))\M', '', 'g'),
    ' +', ' ', 'g'));
  with societies as (
    select s.locality_id, s.point, s.checked_at, s.id
    from private.geocoded_societies s
    join private.localities l on l.id = s.locality_id and l.city_id = city.id
    where s.city_id = city.id and not s.miss
      and (s.norm_name in (place, society_name) or private.ingest_normalize_place(s.name) = place)
  )
  select locality_id, point, 'society' as source into matched from societies
  where (select count(distinct locality_id) from societies) = 1
    and extensions.st_covers(city.bounds, point)
  order by checked_at desc, id limit 1;
  if found then
    return private.ingest_store_locality_resolution(city.id, place, matched.locality_id, matched.point, matched.source);
  end if;

  with landmarks as (
    select m.id, m.point, 'metro' as source, 1 as priority
    from private.metro_stations m where m.city_id = city.id and m.is_operational
      and place in (private.ingest_normalize_place(m.name), private.ingest_normalize_place(m.name) || ' metro station')
    union all
    select h.id, h.point, 'hub', 2
    from private.hubs h where h.city_id = city.id and private.ingest_normalize_place(h.name) = place
  ), snapped as (
    select landmarks.*, private.ingest_snap_locality(city.id, point) as locality_id
    from landmarks where extensions.st_covers(city.bounds, point)
  )
  select locality_id, point, source into matched from snapped s
  where locality_id is not null and not exists (
    select 1 from snapped other where other.priority = s.priority and other.locality_id is distinct from s.locality_id
  )
  order by priority, id limit 1;
  if found then
    return private.ingest_store_locality_resolution(city.id, place, matched.locality_id, matched.point, matched.source);
  end if;
  return jsonb_build_object('status', 'lookup');
end;
$$;

create or replace function private.ingest_cache_locality_resolution(
  p_city_slug text, p_place text, p_lng double precision default null, p_lat double precision default null,
  p_source text default 'geoapify'
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  city private.cities;
  place text := private.ingest_normalize_place(p_place);
  candidate extensions.geometry;
  locality uuid;
  cached jsonb;
begin
  select * into city from private.cities where slug = p_city_slug;
  if not found or length(place) not between 3 and 200 or place is null then
    return jsonb_build_object('status', 'miss');
  end if;
  if p_source is distinct from 'geoapify' then
    raise exception using errcode = '22023', message = 'Unsupported locality geocode source';
  end if;
  if p_lng between -180 and 180 and p_lat between -90 and 90 then
    candidate := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326);
    if extensions.st_covers(city.bounds, candidate) then
      locality := private.ingest_snap_locality(city.id, candidate);
    end if;
  end if;
  if locality is null then
    cached := private.ingest_store_locality_resolution(city.id, place, null, null, 'miss');
    return case when cached->>'status' = 'hit' then cached else jsonb_build_object('status', 'miss') end;
  end if;
  return private.ingest_store_locality_resolution(city.id, place, locality, candidate, p_source);
end;
$$;

create index if not exists ingest_items_unmatched_locality_idx on private.ingest_items (id)
where stage = 'extracted' and 'locality_unmatched' = any(flags);

-- Pagination is read-only. The shared save RPC locks and revalidates each row before updating it.
create or replace function private.ingest_claim_unmatched_localities(p_limit int default 40, p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('remaining_unmatched', (
    select count(*) from private.ingest_items where stage = 'extracted' and 'locality_unmatched' = any(flags)
  ), 'items', coalesce((
    select jsonb_agg(to_jsonb(batch) order by id) from (
      select i.id, i.source_id, i.run_id, c.slug as city_slug, i.raw_text, i.extraction, i.canonical_url,
        i.posted_at, i.seen_at, i.external_id, i.flags, s.kind as source_kind, s.handle as source_handle,
        coalesce(s.config->>'access', s.label) as access
      from private.ingest_items i
      join private.ingest_sources s on s.id = i.source_id
      join private.cities c on c.id = s.city_id
      where i.stage = 'extracted' and 'locality_unmatched' = any(i.flags) and (p_after is null or i.id > p_after)
      order by i.id limit greatest(0, least(coalesce(p_limit, 40), 50))
    ) batch
  ), '[]'::jsonb));
$$;

-- PostgREST exposes public RPCs. Keep the implementation and cache in private.
create or replace function public.ingest_resolve_place_fallback(p_city_slug text, p_place text)
returns jsonb language sql security definer set search_path = '' as $$
  select private.ingest_resolve_place_fallback(p_city_slug, p_place);
$$;

create or replace function public.ingest_cache_locality_resolution(
  p_city_slug text, p_place text, p_lng double precision default null, p_lat double precision default null,
  p_source text default 'geoapify'
)
returns jsonb language sql security definer set search_path = '' as $$
  select private.ingest_cache_locality_resolution(p_city_slug, p_place, p_lng, p_lat, p_source);
$$;

create or replace function public.ingest_claim_unmatched_localities(p_limit int default 40, p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ingest_claim_unmatched_localities(p_limit, p_after);
$$;

revoke all on function private.ingest_normalize_place(text),
  private.ingest_resolution_result(private.locality_resolution_cache), private.ingest_snap_locality(uuid, extensions.geometry),
  private.ingest_store_locality_resolution(uuid, text, uuid, extensions.geometry, text)
  from public, anon, authenticated, service_role;
revoke all on function private.ingest_resolve_place_fallback(text, text),
  private.ingest_cache_locality_resolution(text, text, double precision, double precision, text),
  private.ingest_claim_unmatched_localities(int, uuid), public.ingest_resolve_place_fallback(text, text),
  public.ingest_cache_locality_resolution(text, text, double precision, double precision, text),
  public.ingest_claim_unmatched_localities(int, uuid)
  from public, anon, authenticated;
grant execute on function private.ingest_resolve_place_fallback(text, text),
  private.ingest_cache_locality_resolution(text, text, double precision, double precision, text),
  private.ingest_claim_unmatched_localities(int, uuid), public.ingest_resolve_place_fallback(text, text),
  public.ingest_cache_locality_resolution(text, text, double precision, double precision, text),
  public.ingest_claim_unmatched_localities(int, uuid)
  to gjh_ingest_writer, service_role;

-- Live ingest and rematch share the same deduplication and queue writes.
select extensions.similarity('a', 'b');

create or replace function private.ingest_check_item_excluding(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text,
  p_phone_hashes text[], p_exclude uuid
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
  telegram_city uuid;
begin
  select i.id into existing_id from private.ingest_items i
    where i.source_id = p_source_id and i.external_id = p_external_id
      and (i.stage <> 'failed' or i.run_id is not null) and i.id is distinct from p_exclude;
  if found then reason := 'external_id'; end if;

  -- A channel URL without a post ID is shared by distinct posts.
  if reason is null and url_key is not null
    and url_key !~ '^https://(www\.)?whatsapp\.com/channel/[a-z0-9_-]+$' then
    select i.id into existing_id from private.ingest_items i
      where i.canonical_url is not null and i.stage <> 'failed' and lower(rtrim(i.canonical_url, '/')) = url_key
        and i.id is distinct from p_exclude
        and (p_exclude is null or i.stage <> 'duplicate')
        and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
      order by i.seen_at, i.id limit 1;
    if not found then
      select v.id into existing_id from private.visible_vacancies v
        where lower(rtrim(v.source_url, '/')) = url_key order by v.id limit 1;
    end if;
    if found then reason := 'canonical_url'; end if;
  end if;

  if reason is null and (p_text_hash is not null or length(p_norm_text) >= 40) then
    -- A city-scoped Telegram channel should not lose a post to a different city's text fingerprint.
    select s.city_id into telegram_city
      from private.ingest_sources s join private.cities c on c.id = s.city_id
      where s.id = p_source_id and s.kind = 'tg_channel' and c.slug <> 'pune';
  end if;

  if reason is null and p_text_hash is not null then
    select i.id into existing_id from private.ingest_items i
      where i.text_hash = p_text_hash and i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and i.id is distinct from p_exclude
        and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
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
    if found then reason := 'text_hash'; end if;
  end if;

  if reason is null and length(p_norm_text) >= 40 then
    -- Keep the indexed trigram search independent of post classification. Only inspect candidates
    -- that pass it, starting with the best, and stop at the first compatible one.
    for candidate in
      select i.id, i.norm_text, i.source_id from private.ingest_items i
      where i.seen_at >= recent and i.stage not in ('duplicate', 'failed')
        and i.id is distinct from p_exclude
        and (p_exclude is null or not ('locality_unmatched' = any(i.flags)))
        and not (coalesce(url_key ~ '^https://(www[.])?facebook[.]com/', false) and i.source_id = p_source_id
          and i.canonical_url is null and 'source_link_missing' = any(i.flags)
          and i.seen_at <= now() - interval '7 days' and exists (
            select 1 from private.share_requests expired
            where expired.id = i.share_request_id and (expired.state = 'held'
              or (expired.state = 'dismissed' and expired.reason = 'source_link_hold_expired'))
          ))
        and i.norm_text operator(extensions.%) p_norm_text
        and (telegram_city is null or exists (
          select 1 from private.ingest_sources s where s.id = i.source_id and s.city_id = telegram_city
        ))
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

create or replace function public.ingest_check_item(
  p_source_id uuid, p_external_id text, p_canonical_url text, p_text_hash text, p_norm_text text, p_phone_hashes text[]
)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ingest_check_item_excluding(
    p_source_id, p_external_id, p_canonical_url, p_text_hash, p_norm_text, p_phone_hashes, null
  );
$$;

create or replace function public.ingest_check_unmatched_locality(p_item uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.ingest_check_item_excluding(
    i.source_id, i.external_id, i.canonical_url, i.text_hash, i.norm_text, i.phone_hashes, i.id
  ) || jsonb_build_object('has_phone', cardinality(i.phone_hashes) > 0)
  from private.ingest_items i
  where i.id = p_item and i.stage = 'extracted' and 'locality_unmatched' = any(i.flags)
    and i.share_request_id is null and i.raw_text is not null;
$$;

grant create on schema private, public to gjh_ingest_writer;
alter function private.ingest_check_item_excluding(uuid, text, text, text, text, text[], uuid) owner to gjh_ingest_writer;
alter function public.ingest_check_unmatched_locality(uuid) owner to gjh_ingest_writer;
revoke create on schema private, public from gjh_ingest_writer;
revoke all on function private.ingest_check_item_excluding(uuid, text, text, text, text, text[], uuid),
  public.ingest_check_unmatched_locality(uuid) from public, anon, authenticated;
grant execute on function public.ingest_check_unmatched_locality(uuid) to service_role;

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
  rematch_id uuid := (p_item->>'rematch_id')::uuid;
  original private.ingest_items;
  chrome_link_heal boolean := coalesce((p_item->>'chrome_link_heal')::boolean, false);
begin
  if rematch_id is not null then
    -- Read the original fingerprints before acquiring the same URL and text locks
    -- as ordinary ingest. Revalidate the row under a lock before making changes.
    select * into original from private.ingest_items i where i.id = rematch_id;
    if not found or original.source_id <> source or original.external_id <> external_key
      or original.stage <> 'extracted' or not ('locality_unmatched' = any(original.flags))
      or original.share_request_id is not null or original.raw_text is null or locality is null
      or not exists (
        select 1 from private.localities l join private.ingest_sources s on s.city_id = l.city_id
        where s.id = source and l.id = locality
      ) then
      return jsonb_build_object('stage', coalesce(original.stage, 'extracted'), 'rematch_applied', false);
    end if;
    url := original.canonical_url;
    content_hash := original.text_hash;
    phones := original.phone_hashes;
    run := original.run_id;
  end if;
  if run is not null then
    -- A poll claimed just before the pause must not refill the queue during the cleanup.
    perform 1 from private.ingest_sources s where s.id = source and s.handle ~* '^flatmate($|[_:-])'
      and s.kind = 'portal_search' and s.enabled for share;
    if not found and exists (select 1 from private.ingest_sources s where s.id = source
      and s.handle ~* '^flatmate($|[_:-])' and s.kind = 'portal_search') then
      return case when rematch_id is null then jsonb_build_object('stage', 'skipped_prefilter')
        else jsonb_build_object('stage', 'extracted', 'rematch_applied', false) end;
    end if;
    if rematch_id is null then
      perform 1 from private.ingest_runs r where r.id = run and r.source_id = source
        and r.status = 'running' and r.lease_until > clock_timestamp() for share;
      if not found then raise exception using errcode = 'PT409', message = 'Ingest run lease no longer active'; end if;
    end if;
  end if;

  -- Serialize exact duplicates across overlapping runs and curator publication.
  if url is not null then perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(url, '/')), 93412)); end if;
  if content_hash is not null then perform pg_advisory_xact_lock(hashtextextended(content_hash, 93413)); end if;
  if chrome_link_heal then
    perform pg_advisory_xact_lock(hashtextextended(source::text || ':' || external_key, 93415));
  end if;
  if rematch_id is not null then
    perform 1 from private.ingest_items i where i.id = rematch_id and i.stage = 'extracted'
      and 'locality_unmatched' = any(i.flags) and i.share_request_id is null
      and i.raw_text = original.raw_text and i.text_hash is not distinct from content_hash
      and i.canonical_url is not distinct from url and i.extraction is not distinct from original.extraction
      for update;
    if not found then return jsonb_build_object('stage', 'extracted', 'rematch_applied', false); end if;
    flags := array(select distinct flag from unnest(original.flags || flags) as f(flag)
      where flag <> 'locality_unmatched' order by flag);
  end if;
  if item_stage <> 'duplicate' or (chrome_link_heal and url is not null) then
    duplicate_check := private.ingest_check_item_excluding(source, external_key, url, content_hash,
      case when rematch_id is null then p_item->>'norm_text' else original.norm_text end, phones, rematch_id);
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
    coalesce(original.seen_at, (p_item->>'seen_at')::timestamptz, now()),
    coalesce(original.raw_text, p_item->>'raw_text'),
    case when rematch_id is null then p_item->>'norm_text' else original.norm_text end,
    content_hash, phones, item_stage, coalesce(nullif(p_item->'extraction', 'null'), original.extraction),
    coalesce(original.usage, nullif(p_item->'usage', 'null')),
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
  where (rematch_id is null and ingest_items.stage = 'failed' and ingest_items.run_id is null and excluded.run_id is null)
    or ingest_items.id = rematch_id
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

  return jsonb_build_object('id', item.id, 'stage', item.stage, 'share_request_id', item.share_request_id, 'cluster_id', item.cluster_id, 'held', request_state = 'held')
    || case when rematch_id is not null then jsonb_build_object('rematch_applied', true) else '{}'::jsonb end;
end
$$;
