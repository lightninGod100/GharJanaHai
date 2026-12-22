-- Only expand public Pune search routes with verified server-rendered results.
with localities(slug, position) as (
  select * from unnest(array[
    'kharadi', 'hinjewadi', 'wakad', 'baner', 'viman-nagar', 'wagholi',
    'hadapsar', 'balewadi', 'kothrud', 'aundh', 'magarpatta', 'pimple-saudagar'
  ]) with ordinality
), configs(handle, poll_config) as (
  values
    ('magicbricks_pune', jsonb_build_object(
      'url', 'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Pune&postedSince=1',
      'max_pages', 10
    )),
    ('nobroker_pune', jsonb_build_object(
      'url', 'https://www.nobroker.in/flats-for-rent-in-pune_pune',
      'max_pages', 10
    )),
    ('nextflat_pune', jsonb_build_object(
      'url', 'https://nextflat.in/flats/flats-in-pune',
      'max_pages', 10
    )),
    ('nobroker_pg_pune', jsonb_build_object(
      'url', 'https://www.nobroker.in/pg-in-pune_pune',
      'max_pages', 1,
      'urls', (select jsonb_agg('https://www.nobroker.in/pg-in-' || replace(slug, '-', '_') || '_pune' order by position) from localities)
    )),
    ('flatmate_pune', jsonb_build_object(
      'url', 'https://www.flatmate.in/flats-for-rent-in-pune',
      'max_pages', 1,
      'urls', (select jsonb_agg('https://www.flatmate.in/flats-for-rent-in-' || slug || '-pune' order by position) from localities)
    )),
    ('flatmate_pg_pune', jsonb_build_object(
      'url', 'https://www.flatmate.in/pg-in-pune',
      'max_pages', 1,
      'urls', (select jsonb_agg('https://www.flatmate.in/pg-in-' || slug || '-pune' order by position) from localities)
    ))
)
update private.ingest_sources as source
set config = (source.config - 'urls') || configs.poll_config
from configs
where source.handle = configs.handle
  and source.kind = 'portal_search'
  and source.enabled;
