-- Operator-only export. Contains public-area and office coordinates, no tenant data.
select jsonb_build_object(
  'localities', (select jsonb_agg(jsonb_build_object('id', l.id, 'point',
    jsonb_build_array(extensions.st_x(l.representative_point), extensions.st_y(l.representative_point)))
      order by l.id)
    from private.localities l join private.cities c on c.id=l.city_id
    where c.slug='pune' and c.public_enabled and l.representative_point is not null),
  'hubs', (select jsonb_agg(jsonb_build_object('id', h.id, 'point',
    jsonb_build_array(extensions.st_x(h.point), extensions.st_y(h.point)))
      order by h.sort_order,h.id)
    from private.hubs h join private.cities c on c.id=h.city_id where c.slug='pune' and c.public_enabled)
) as manifest;
