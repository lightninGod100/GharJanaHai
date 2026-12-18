-- Approximate locality centers. PostGIS takes longitude first.
insert into private.localities (city_id, name, representative_point)
select c.id, l.name, extensions.st_setsrid(extensions.st_makepoint(l.longitude, l.latitude), 4326)
from private.cities c
cross join (values
  ('Wadgaon Sheri', 73.9259, 18.5535),
  ('Dhayari', 73.8124, 18.4452),
  ('Bhosari', 73.8499, 18.6298),
  ('Pimpri', 73.8037, 18.6279),
  ('Chinchwad', 73.7868, 18.6298),
  ('Akurdi', 73.7676, 18.6492),
  ('Model Colony', 73.8358, 18.5326),
  ('Camp', 73.8786, 18.5158)
) l(name, longitude, latitude)
where c.slug = 'pune'
on conflict (city_id, name) do nothing;

update private.localities l
set aliases = l.aliases || array(
  select alias
  from unnest(a.aliases) as incoming(alias)
  where not (alias = any(l.aliases))
)
from private.cities c
cross join (values
  ('Wadgaon Sheri', array['Vadgaon Sheri', 'Wadgaonsheri', 'Vadgaonsheri']),
  ('Hinjewadi', array['Hinjawadi']),
  ('NIBM', array['NIBM Road']),
  ('Camp', array['Pune Camp'])
) a(name, aliases)
where l.city_id = c.id and c.slug = 'pune' and l.name = a.name
  and not (l.aliases @> a.aliases);
