create table private.waitlist (
  id uuid primary key default gen_random_uuid(),
  city text not null check (city in ('pune','bangalore','chennai','delhi','gurgaon','hyderabad','mumbai')),
  property_type text not null check (property_type in ('flat','pg')),
  contact_type text not null check (contact_type in ('email','phone')),
  contact text not null check (length(contact) between 1 and 254),
  created_at timestamptz not null default now(),
  unique (contact_type,contact)
);

create table private.waitlist_windows (
  ip_digest text not null check (ip_digest ~ '^[a-f0-9]{64}$'),
  window_start bigint not null,
  used integer not null check (used between 1 and 30),
  primary key (window_start,ip_digest)
);

alter table private.waitlist enable row level security;
alter table private.waitlist_windows enable row level security;
revoke all on private.waitlist,private.waitlist_windows from public,anon,authenticated,service_role;

-- Zero acknowledges both a new contact and a duplicate. A positive value is Retry-After in seconds.
create function public.join_waitlist(
  p_ip_digest text,p_city text,p_property text,p_contact_type text,p_contact text
) returns integer language plpgsql security definer set search_path='' as $$
declare
  observed_at numeric := extract(epoch from clock_timestamp());
  window_start_at bigint := floor(observed_at/900)::bigint*900;
  accepted integer;
begin
  if coalesce(p_ip_digest,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_city,'') not in ('pune','bangalore','chennai','delhi','gurgaon','hyderabad','mumbai')
    or coalesce(p_property,'') not in ('flat','pg')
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
  values(p_city,p_property,p_contact_type,p_contact)
  on conflict (contact_type,contact) do nothing;
  return 0;
end
$$;

revoke all on function public.join_waitlist(text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.join_waitlist(text,text,text,text,text) to service_role;
