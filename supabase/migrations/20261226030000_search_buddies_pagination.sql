create or replace function public.list_search_buddies_page(p_query jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  city text := coalesce(p_query->>'city', 'all');
  mode text := p_query->>'mode';
  area_term text := nullif(lower(btrim(p_query->>'area')), '');
  area_pattern text;
  filter_gender text := p_query->>'gender';
  max_budget numeric;
  sort_mode text := coalesce(p_query->>'sort', 'newest');
  page_size integer := 24;
  cursor_value jsonb := nullif(p_query->'cursor', 'null'::jsonb);
  scope jsonb;
  cursor_budget integer;
  cursor_created_at timestamptz;
  cursor_id uuid;
  actor uuid := private.hunt_actor();
begin
  if jsonb_typeof(p_query) is distinct from 'object'
    or exists (
      select from jsonb_each(p_query) field
      where field.key in ('city', 'mode', 'area', 'gender', 'sort')
        and jsonb_typeof(field.value) not in ('string', 'null')
    )
    or (city <> 'all' and not exists (select from private.cities c where c.slug = city))
    or mode not in ('team_up', 'room_seeker')
    or filter_gender not in ('female', 'male')
    or sort_mode not in ('newest', 'budget-asc', 'budget-desc')
  then raise exception using errcode = '22023', message = 'Invalid search filters'; end if;

  if p_query->>'max_budget' is not null then
    if jsonb_typeof(p_query->'max_budget') <> 'number' or p_query->>'max_budget' !~ '^[0-9]+$' then
      raise exception using errcode = '22023', message = 'Invalid maximum budget';
    end if;
    max_budget := (p_query->>'max_budget')::numeric;
  end if;

  if p_query->>'page_size' is not null then
    if jsonb_typeof(p_query->'page_size') <> 'number' or p_query->>'page_size' !~ '^([1-9]|[1-3][0-9]|4[0-8])$' then
      raise exception using errcode = '22023', message = 'Invalid page size';
    end if;
    page_size := (p_query->>'page_size')::integer;
  end if;

  area_pattern := '%' || replace(replace(replace(area_term, chr(92), chr(92) || chr(92)),
    '%', chr(92) || '%'), '_', chr(92) || '_') || '%';
  scope := jsonb_build_object('city', city, 'mode', mode, 'area', area_term, 'gender', filter_gender,
    'max_budget', max_budget, 'sort', sort_mode);

  if cursor_value is not null then
    if jsonb_typeof(cursor_value) <> 'object'
      or cursor_value->'scope' is distinct from scope
      or jsonb_typeof(cursor_value->'sort_budget') is distinct from 'number'
      or cursor_value->>'sort_budget' !~ '^-?[0-9]+$'
      or jsonb_typeof(cursor_value->'created_at') is distinct from 'string'
      or jsonb_typeof(cursor_value->'id') is distinct from 'string'
    then raise exception using errcode = '22023', message = 'Invalid search cursor'; end if;

    begin
      cursor_budget := (cursor_value->>'sort_budget')::integer;
      cursor_created_at := (cursor_value->>'created_at')::timestamptz;
      cursor_id := (cursor_value->>'id')::uuid;
    exception when data_exception then
      raise exception using errcode = '22023', message = 'Invalid search cursor';
    end;
    if not isfinite(cursor_created_at) or (sort_mode = 'newest' and cursor_budget <> 0)
      or (sort_mode = 'budget-asc' and cursor_budget > 0)
      or (sort_mode = 'budget-desc' and cursor_budget < 0 and cursor_budget <> -2147483648)
    then raise exception using errcode = '22023', message = 'Invalid search cursor'; end if;
  end if;

  return (
    with matched as materialized (
      select b.id, b.created_at,
        -- One descending key for every sort. The minimum int is below all known budgets, even when negated.
        case sort_mode
          when 'budget-asc' then coalesce(-budget.amount, -2147483648)
          when 'budget-desc' then coalesce(budget.amount, -2147483648)
          else 0
        end as sort_budget
      from private.search_buddies b
      join private.cities c on c.slug = b.city_slug and c.public_enabled
      cross join lateral (select coalesce(b.budget_max_inr, b.budget_min_inr) as amount) budget
      where (city = 'all' or b.city_slug = city)
        and b.state = 'active' and b.expires_at > now()
        and (mode is null or b.seeker_mode = mode)
        and (filter_gender is null or b.gender = filter_gender::private.gender)
        and (max_budget is null or budget.amount <= max_budget)
        and (area_pattern is null or exists (
          select from unnest(b.preferred_areas) area(name)
          where lower(area.name) like area_pattern escape chr(92)
        ))
    ), candidates as (
      select m.*, row_number() over (order by m.sort_budget desc, m.created_at desc, m.id desc) as position
      from matched m
      where cursor_value is null or (m.sort_budget, m.created_at, m.id) < (cursor_budget, cursor_created_at, cursor_id)
      order by m.sort_budget desc, m.created_at desc, m.id desc
      limit page_size + 1
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(private.buddy_card(b, actor, r.state) order by candidate.position)
        from candidates candidate
        join private.search_buddies b on b.id = candidate.id
        left join private.buddy_connections r on r.buddy_id = b.id and r.requester_id = actor
        where candidate.position <= page_size
      ), '[]'::jsonb),
      'total', (select count(*) from matched),
      'next_cursor', case when exists (select from candidates where position > page_size) then (
        select jsonb_build_object('scope', scope, 'sort_budget', sort_budget, 'created_at', created_at, 'id', id)
        from candidates where position = page_size
      ) end
    )
  );
end
$$;

alter function public.list_search_buddies_page(jsonb) owner to postgres;
revoke all on function public.list_search_buddies_page(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.list_search_buddies_page(jsonb) to anon, authenticated, service_role;
