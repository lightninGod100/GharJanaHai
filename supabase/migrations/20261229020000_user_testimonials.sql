create table if not exists private.testimonials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  author_name text not null check (
    length(author_name) between 2 and 80 and author_name !~ '^[[:space:]]|[[:space:]]$'
  ),
  city text check (
    length(city) <= 60 and city !~ '^[[:space:]]|[[:space:]]$'
  ),
  comment text not null check (
    length(comment) between 15 and 500 and comment !~ '^[[:space:]]|[[:space:]]$'
  ),
  curator_tag text check (
    length(curator_tag) <= 60 and curator_tag !~ '^[[:space:]]|[[:space:]]$'
  ),
  show_on_home boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);

create index if not exists testimonials_home_created_at_idx
  on private.testimonials (show_on_home, created_at desc)
  where show_on_home = true and status = 'approved';
create index if not exists testimonials_created_at_idx
  on private.testimonials (created_at desc);
create index if not exists testimonials_user_created_at_idx
  on private.testimonials (user_id, created_at desc);

alter table private.testimonials enable row level security;
revoke all on private.testimonials from public, anon, authenticated, service_role;

create or replace function public.submit_testimonial(
  p_name text,
  p_city text default null,
  p_comment text default ''
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  edge_whitespace constant text := '^[[:space:]]+|[[:space:]]+$';
  author text := regexp_replace(p_name, edge_whitespace, '', 'g');
  city_name text := nullif(regexp_replace(p_city, edge_whitespace, '', 'g'), '');
  body text := regexp_replace(p_comment, edge_whitespace, '', 'g');
  submitted_at timestamptz;
  submission_id uuid;
begin
  if length(coalesce(author, '')) not between 2 and 80
    or length(coalesce(body, '')) not between 15 and 500
    or length(city_name) > 60
    or concat_ws(' ', author, city_name, body) ~* 'https?://|www[.]'
  then
    raise exception using errcode = '22023', message = 'Invalid testimonial submission';
  end if;

  -- Serialize each user's submissions and the shared anonymous bucket.
  perform pg_advisory_xact_lock(hashtext('private.testimonials'), coalesce(hashtext(actor::text), 0));
  submitted_at := clock_timestamp();

  if actor is null then
    if exists (
      select 1 from private.testimonials t
      where t.user_id is null and t.created_at > submitted_at - interval '1 hour'
      offset 29 limit 1
    ) then
      raise exception using errcode = 'PT429', message = 'Testimonial submission limit reached';
    end if;
  elsif exists (
    select 1 from private.testimonials t
    where t.user_id = actor and t.created_at > submitted_at - interval '24 hours'
    offset 2 limit 1
  ) then
    raise exception using errcode = 'PT429', message = 'Testimonial submission limit reached';
  end if;

  insert into private.testimonials (user_id, author_name, city, comment, status, show_on_home, created_at)
  values (actor, author, city_name, body, 'pending', false, submitted_at)
  returning id into submission_id;

  return jsonb_build_object('id', submission_id, 'created_at', submitted_at);
end
$$;

create or replace function public.homepage_testimonials()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc), '[]'::jsonb)
  from (
    select id, author_name, city, comment, curator_tag, created_at
    from private.testimonials
    where show_on_home = true and status = 'approved'
    order by created_at desc, id desc
    limit 10
  ) t
$$;

create or replace function public.curator_list_testimonials()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
begin
  if not private.is_curator(actor) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;

  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc), '[]'::jsonb)
    from (
      select id, author_name, city, comment, curator_tag, show_on_home, status,
             created_at, reviewed_at, user_id is not null as is_signed_in
      from private.testimonials
    ) t
  );
end
$$;

create or replace function public.curator_update_testimonial(
  p_id uuid,
  p_show_on_home boolean default null,
  p_curator_tag text default null,
  p_status text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  tag text := nullif(regexp_replace(p_curator_tag, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  updated private.testimonials%rowtype;
begin
  if not private.is_curator(actor) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;

  if length(tag) > 60 or p_status not in ('pending', 'approved', 'dismissed') then
    raise exception using errcode = '22023', message = 'Invalid testimonial review';
  end if;

  update private.testimonials t
  set show_on_home = case when p_status = 'dismissed' then false
                         else coalesce(p_show_on_home, t.show_on_home) end,
      curator_tag = case when p_curator_tag is null then t.curator_tag else tag end,
      status = case when p_status = 'dismissed' then 'dismissed'
                    when p_show_on_home is true then 'approved'
                    else coalesce(p_status, t.status) end,
      reviewed_at = now(),
      reviewed_by = auth.uid()
  where t.id = p_id
  returning t.* into updated;

  if not found then
    raise exception using errcode = 'P0002', message = 'Testimonial not found';
  end if;

  return to_jsonb(updated);
end
$$;

revoke all on function public.submit_testimonial(text, text, text), public.homepage_testimonials(),
  public.curator_list_testimonials(), public.curator_update_testimonial(uuid, boolean, text, text)
  from public, anon, authenticated, service_role;

grant execute on function public.submit_testimonial(text, text, text), public.homepage_testimonials()
  to anon, authenticated;
grant execute on function public.curator_list_testimonials(),
  public.curator_update_testimonial(uuid, boolean, text, text) to authenticated;
