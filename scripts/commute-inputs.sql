-- Operator-only export. Defaults to Pune.
-- For Bengaluru, set PGOPTIONS='-c gharjanahai.commute_city=bengaluru' for the psql session.
with city as (
  select id, slug from private.cities
  where slug = coalesce(nullif(current_setting('gharjanahai.commute_city', true), ''), 'pune')
)
select jsonb_build_object(
  'city', (select slug from city),
  'localities', coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'point', jsonb_build_array(
      extensions.st_x(l.representative_point), extensions.st_y(l.representative_point))) order by l.id)
    from private.localities l join city on city.id = l.city_id
    where l.representative_point is not null
  ), '[]'::jsonb),
  'hubs', coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'point', jsonb_build_array(
      extensions.st_x(h.point), extensions.st_y(h.point))) order by h.id)
    from private.hubs h join city on city.id = h.city_id
  ), '[]'::jsonb)
) as manifest;
