-- Synthetic hosted dev fixture. Apply only on verified gharjanahai-dev.
do $$
declare
  rows jsonb;
begin
  if not exists (select 1 from private.listings
    where id='10000000-0000-4000-8000-000000000001' and is_demo)
  then raise exception 'Missing known Slice 1 demo catalog'; end if;

  with morning as (
    select l.id as locality_id, h.id as hub_id, 'home_to_office' as direction, m.mode,
      case when l.name='Kharadi' and h.slug='eon-it-park' and m.mode='car' then 1140
        when l.name='Kharadi' and h.slug='eon-it-park' then 660
        when l.name='Kharadi' and h.slug='wtc-kharadi' and m.mode='car' then 1380
        when l.name='Kharadi' and h.slug='wtc-kharadi' then 840
      end as seconds
    from private.cities c
    join private.localities l on l.city_id=c.id join private.hubs h on h.city_id=c.id
    cross join (values ('car'),('motorbike')) m(mode)
    where c.slug='pune' and l.representative_point is not null
  ), directional as (
    select * from morning
    union all
    select l.id,h.id,'office_to_home','car',420
    from private.localities l join private.hubs h on h.city_id=l.city_id
    where l.name='Kharadi' and h.slug='eon-it-park' and l.representative_point is not null
  )
  select jsonb_agg(jsonb_build_object('locality_id',locality_id,'hub_id',hub_id,'direction',direction,
    'mode',mode,'seconds',seconds,'distance_m',case when seconds is not null then 3200 end,
    'peak_evidence',case when seconds=1140 then '{"label":"synthetic only","seconds":1680}'::jsonb end
  ) order by locality_id,hub_id,direction,mode) into rows from directional;

  perform private.publish_commutes('a3000000-0000-4000-8000-000000000001',true,'synthetic-dev',rows);
  perform private.import_pois((select jsonb_agg(jsonb_build_object('type','node','id',city.fixture_offset+poi.ordinal,
    'category',poi.category,'name',poi.name,'lng',city.lng+poi.ordinal*.00011,'lat',city.lat))
    from (values (91000000,73.951,18.549),(92000000,73.781,18.561),(93000000,73.850,18.510)) city(fixture_offset,lng,lat)
    cross join (values
      (1,'market','Demo Market'),(2,'pharmacy','Demo Pharmacy'),(3,'nightlife','Demo Pub'),
      (4,'cafe','Demo Café'),(5,'fitness','Demo Gym'),(6,'transit','Demo Metro Station')
    ) poi(ordinal,category,name)
  ) || '[{"type":"node","id":94000001,"category":"transit","name":"Demo transit out of range","lng":74.10,"lat":18.735}]'::jsonb,true);
end
$$;
