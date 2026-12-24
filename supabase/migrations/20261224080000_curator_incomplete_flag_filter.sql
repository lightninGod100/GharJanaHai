begin;

-- The optional third argument keeps the city-aware call compatible.
-- The existing one-argument overload still returns only the items array.
drop function if exists public.curator_incomplete_ingest(boolean, text);

create or replace function public.curator_incomplete_ingest(
  p_include_test boolean, p_city text, p_flag text default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  return (
    with visible as (
      select i.id, s.label as source, i.canonical_url, i.flags, i.seen_at, left(i.raw_text, 500) as excerpt,
        test_data.is_test, c.slug as city
      from private.ingest_items i
      join private.ingest_sources s on s.id = i.source_id
      join private.cities c on c.id = s.city_id
      cross join lateral (
        select coalesce(i.canonical_url ~* 'example\.invalid', false)
          or coalesce((i.extraction->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
      ) test_data
      where i.stage in ('extracted', 'failed') and i.share_request_id is null and i.purge_after > now()
        and not (i.stage = 'extracted' and i.flags @> array['low_detail_no_rent']
          and i.seen_at <= now() - interval '7 days')
        and (p_include_test or not test_data.is_test)
    ), city_rows as (
      select * from visible where p_city is null or city = p_city
    ), filtered as (
      select * from city_rows where nullif(p_flag, '') is null or p_flag = any(flags)
    ), recent as (
      select * from filtered order by seen_at desc, id limit 100
    ), city_counts as (
      select city, count(*) as count from visible group by city
    ), flag_counts as (
      select flag, count(distinct city_rows.id) as count
      from city_rows cross join lateral unnest(flags) as issue(flag)
      group by flag
    )
    select jsonb_build_object(
      'items', (select coalesce(jsonb_agg(to_jsonb(r) order by r.seen_at desc, r.id), '[]') from recent r),
      'filtered_total', (select count(*) from filtered),
      'available_cities', (select coalesce(jsonb_agg(to_jsonb(cc) order by cc.count desc, cc.city), '[]') from city_counts cc),
      'available_flags', (select coalesce(jsonb_agg(to_jsonb(f) order by f.count desc, f.flag), '[]') from flag_counts f)
    )
  );
end
$$;

alter function public.curator_incomplete_ingest(boolean, text, text) owner to postgres;
revoke all on function public.curator_incomplete_ingest(boolean, text, text) from public, anon, authenticated, service_role;
grant execute on function public.curator_incomplete_ingest(boolean, text, text) to authenticated;

commit;
