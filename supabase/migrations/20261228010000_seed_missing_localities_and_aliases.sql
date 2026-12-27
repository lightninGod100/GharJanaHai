-- Residential localities and exact spellings observed in the frozen 48-hour ingest replay.
-- Qualify NCR sectors because sector numbers repeat across cities and suburbs.
insert into private.localities (city_id, name, representative_point)
select city.id, seed.name, extensions.st_setsrid(extensions.st_makepoint(seed.lng, seed.lat), 4326)
from (values
  ('bengaluru', 'Balagere', 77.72807, 12.93772), -- OSM node 833667966
  ('chennai', 'Alwarthirunagar', 80.18798, 13.04432), -- OSM node 4489923165
  ('chennai', 'Kovilambakkam', 80.20145, 12.94574), -- Kovilambakkam locality, Wikipedia
  ('chennai', 'Sithalapakkam', 80.19250, 12.88200), -- Wikidata Q7531836
  ('chennai', 'Thalambur', 80.20888, 12.84921), -- OSM node 335758183
  ('chennai', 'Urapakkam', 80.07216, 12.86367), -- OSM node 1180849775
  ('delhi_ncr', 'East of Kailash', 77.25313, 28.55893), -- Mapcarta 32876030
  ('delhi_ncr', 'Hari Nagar', 77.12047, 28.62913), -- Hari Nagar, West Delhi, Elevation Map
  ('delhi_ncr', 'Panchsheel Park', 77.21408, 28.54335), -- OSM node 355435817
  ('delhi_ncr', 'Sector 30 Gurgaon', 77.05590, 28.46170), -- Housing.com, Sector 30 Gurgaon
  ('delhi_ncr', 'Sector 47 Gurgaon', 77.04700, 28.42580), -- Housing.com, Sector 47 Gurgaon
  ('delhi_ncr', 'Sector 55 Gurgaon', 77.11050, 28.42700), -- Housing.com, Sector 55 Gurgaon
  ('delhi_ncr', 'Sector 61 Gurgaon', 77.09669, 28.41017), -- Housing.com, Sector 61 Gurgaon
  ('delhi_ncr', 'Sector 70A Gurgaon', 77.02204, 28.38467), -- OSM node 2735856069
  ('delhi_ncr', 'Sector 92 Gurgaon', 76.91490, 28.40920), -- Housing.com, Sector 92 Gurgaon
  ('delhi_ncr', 'Tilak Nagar Delhi', 77.08956, 28.64020), -- Tilak Nagar (Delhi), Wikipedia
  ('hyderabad', 'Jeedimetla', 78.47866, 17.50965), -- Residential suburb, OSM node 2923086475
  ('hyderabad', 'Jodimetla', 78.65071, 17.42212), -- India Post branch office
  ('hyderabad', 'Langar Houz', 78.42080, 17.37820), -- Langar Houz locality, Wikipedia
  ('hyderabad', 'Yellareddyguda', 78.44215, 17.43343), -- Housing.com, Yella Reddy Guda
  ('pune', 'Mamurdi', 73.72261, 18.68524) -- OSM node 11516508280
) as seed(city_slug, name, lng, lat)
join private.cities city on city.slug = seed.city_slug
on conflict (city_id, name) do nothing;

-- Mumbai already owns bare Tilak Nagar. Bengaluru's MG Road row already has
-- Ashok Nagar Bengaluru, and Museum Road is in the same neighborhood.
update private.localities locality
set aliases = locality.aliases || array(
  select distinct alias
  from unnest(seed.aliases) as aliases(alias)
  where not (alias = any(locality.aliases))
  order by alias
)
from private.cities city
join (values
  ('bengaluru', 'Bellandur', array['Devarabeesnahalli']::text[]),
  ('bengaluru', 'MG Road', array['Museum Road']),
  ('chennai', 'Alwarthirunagar', array['Alwartirunagar']),
  ('chennai', 'Kandanchavadi', array['Kandhanchavadi']),
  ('chennai', 'Mogappair', array['Mogapair West']),
  ('chennai', 'Sholinganallur', array['Shollinganallur']),
  ('chennai', 'Thalambur', array['Thazhambur']),
  ('chennai', 'Thoraipakkam', array['Oggiyamduraipakkam']),
  ('delhi_ncr', 'Chattarpur', array['Chhattrpur', 'Chhattatpur Enclavr']),
  ('delhi_ncr', 'DLF Phase 1', array['DLF Ph 1']),
  ('delhi_ncr', 'DLF Phase 2', array['DLF Ph 2']),
  ('delhi_ncr', 'East of Kailash', array['Mount Kailash EOK']),
  ('delhi_ncr', 'Greater Kailash', array['Gk1']),
  ('delhi_ncr', 'Sector 30 Gurgaon', array['Gurgaon Sector 30', 'Sector 30 Gurugram', 'Gurugram Sector 30']),
  ('delhi_ncr', 'Sector 47 Gurgaon', array['Gurgaon Sector 47', 'Sector 47 Gurugram', 'Gurugram Sector 47']),
  ('delhi_ncr', 'Sector 55 Gurgaon', array['Gurgaon Sector 55', 'Sector 55 Gurugram', 'Gurugram Sector 55']),
  ('delhi_ncr', 'Sector 61 Gurgaon', array['Gurgaon Sector 61', 'Sector 61 Gurugram', 'Gurugram Sector 61']),
  ('delhi_ncr', 'Sector 70A Gurgaon', array['Gurgaon Sector 70A', 'Sector 70A Gurugram', 'Gurugram Sector 70A']),
  ('delhi_ncr', 'Sector 92 Gurgaon', array['Gurgaon Sector 92', 'Sector 92 Gurugram', 'Gurugram Sector 92']),
  ('delhi_ncr', 'Tilak Nagar Delhi', array['Tilak Nagar New Delhi', 'Tilak Nagar West Delhi']),
  ('hyderabad', 'Gopanpally', array['Gopanpalle']),
  ('hyderabad', 'SR Nagar', array['SR Ngaar']),
  ('hyderabad', 'Yellareddyguda', array['Yella Reddy Guda']),
  ('mumbai', 'Andheri West', array['Ansheri West']),
  ('pune', 'Gokhale Nagar', array['Gokhlenagar']),
  ('pune', 'Wadgaon Sheri', array['Wadgoan Sheri'])
) as seed(city_slug, name, aliases) on city.slug = seed.city_slug
where locality.city_id = city.id and locality.name = seed.name
  and not locality.aliases @> seed.aliases;
