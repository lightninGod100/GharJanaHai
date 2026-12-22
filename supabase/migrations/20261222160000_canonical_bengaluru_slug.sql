alter table private.rentmeup_archive drop constraint rentmeup_archive_city_check;
update private.rentmeup_archive set city = 'bengaluru' where city = 'bangalore';
alter table private.rentmeup_archive add constraint rentmeup_archive_city_check check (city = 'bengaluru');

create or replace function private.rentmeup_archive_upsert(p_rows jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  affected integer;
  seen_at timestamptz := statement_timestamp();
begin
  insert into private.rentmeup_archive as archive (
    source, external_id, city, canonical_url, title, raw_description, rent_inr,
    address, latitude, longitude, posted_at, photo_urls, json_ld, first_seen_at, last_seen_at
  )
  select 'rentmeup', external_id, 'bengaluru', canonical_url, title, raw_description, rent_inr,
    address, latitude, longitude, posted_at, photo_urls, json_ld, seen_at, seen_at
  from jsonb_to_recordset(p_rows) as row(
    external_id text, canonical_url text, title text, raw_description text,
    rent_inr integer, address jsonb, latitude double precision, longitude double precision,
    posted_at timestamptz, photo_urls text[], json_ld jsonb
  )
  on conflict (source, external_id) do update set
    canonical_url = excluded.canonical_url,
    title = excluded.title,
    raw_description = excluded.raw_description,
    rent_inr = excluded.rent_inr,
    address = excluded.address,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    posted_at = excluded.posted_at,
    photo_urls = excluded.photo_urls,
    json_ld = excluded.json_ld,
    last_seen_at = greatest(archive.last_seen_at, excluded.last_seen_at);

  get diagnostics affected = row_count;
  return affected;
end;
$$;

alter table private.waitlist drop constraint waitlist_city_check;
update private.waitlist set city = 'bengaluru' where city = 'bangalore';
alter table private.waitlist add constraint waitlist_city_check
  check (city in ('pune','bengaluru','chennai','delhi','gurgaon','hyderabad','mumbai'));

create or replace function public.join_waitlist(
  p_ip_digest text,p_city text,p_property text,p_contact_type text,p_contact text
) returns integer language plpgsql security definer set search_path='' as $$
declare
  observed_at numeric := extract(epoch from clock_timestamp());
  window_start_at bigint := floor(observed_at/900)::bigint*900;
  accepted integer;
  city_slug text := case when p_city = 'bangalore' then 'bengaluru' else p_city end;
begin
  if coalesce(p_ip_digest,'') !~ '^[a-f0-9]{64}$'
    or coalesce(city_slug,'') not in ('pune','bengaluru','chennai','delhi','gurgaon','hyderabad','mumbai')
    or coalesce(p_property,'') not in ('flat','pg','broker')
    or coalesce(p_contact_type,'') not in ('email','phone')
    or length(coalesce(p_contact,'')) not between 1 and 254
    or (p_contact_type='phone' and p_contact !~ '^\+[1-9][0-9]{7,14}$')
    or (p_contact_type='email' and
      (p_contact <> lower(btrim(p_contact)) or p_contact !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
  then
    raise exception using errcode='22023',message='Invalid waitlist submission';
  end if;

  -- A bounded sweep prevents expired windows from accumulating during normal traffic.
  with expired as (
    select window_start,ip_digest from private.waitlist_windows
    where window_start<window_start_at
    order by window_start,ip_digest limit 100 for update skip locked
  )
  delete from private.waitlist_windows counters using expired
  where counters.window_start=expired.window_start and counters.ip_digest=expired.ip_digest;

  insert into private.waitlist_windows as counters(window_start,ip_digest,used)
  values(window_start_at,p_ip_digest,1)
  on conflict (window_start,ip_digest) do update set used=counters.used+1 where counters.used<30
  returning used into accepted;

  if accepted is null then
    return least(900,greatest(1,ceil(window_start_at+900-extract(epoch from clock_timestamp()))::integer));
  end if;

  insert into private.waitlist(city,property_type,contact_type,contact)
  values(city_slug,p_property,p_contact_type,p_contact)
  on conflict (contact_type,contact,property_type) do nothing;
  return 0;
end
$$;
