alter table private.testimonials add column if not exists rating smallint check (rating between 1 and 5);

drop function if exists public.submit_testimonial(text, text, text);

create or replace function public.submit_testimonial(
  p_name text,
  p_city text default null,
  p_comment text default '',
  p_rating smallint default null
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

  if p_rating is not null and p_rating not between 1 and 5 then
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

  insert into private.testimonials (user_id, author_name, city, comment, rating, status, show_on_home, created_at)
  values (actor, author, city_name, body, p_rating, 'pending', false, submitted_at)
  returning id into submission_id;

  return jsonb_build_object('id', submission_id, 'created_at', submitted_at);
end
$$;

create or replace function public.homepage_testimonials()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc), '[]'::jsonb)
  from (
    select id, author_name, city, comment, rating, curator_tag, created_at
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
      select id, author_name, city, comment, rating, curator_tag, show_on_home, status,
             created_at, reviewed_at, user_id is not null as is_signed_in
      from private.testimonials
    ) t
  );
end
$$;

revoke all on function public.submit_testimonial(text, text, text, smallint)
  from public, anon, authenticated, service_role;

grant execute on function public.submit_testimonial(text, text, text, smallint)
  to anon, authenticated;
