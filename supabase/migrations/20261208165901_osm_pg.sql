insert into private.localities(id,city_id,name)
select md5('pune:default-locality')::uuid,id,'Pune' from private.cities where slug='pune'
on conflict(city_id,name) do nothing;

create function private.import_pg_places(p_rows jsonb,p_demo boolean default false)
returns integer language plpgsql set search_path='' as $$
declare result integer;
begin
 if jsonb_typeof(p_rows) is distinct from 'array' or p_demo is null then
   raise exception using errcode='22023',message='Invalid OSM property import';
 end if;
 if jsonb_array_length(p_rows) not between 1 and 2000 then
   raise exception using errcode='22023',message='Invalid OSM property batch size';
 end if;
 insert into private.properties(id,locality_id,title,point,precision,category,is_public,is_demo,source_key)
 select md5(k.source_key)::uuid,coalesce(nearby.id,fallback.id),btrim(p.name),point.value,'approx_area','pg',true,p_demo,k.source_key
 from jsonb_to_recordset(p_rows) as p(type text,id bigint,name text,lng double precision,lat double precision)
 join private.cities c on c.slug='pune' and c.public_enabled
 join private.localities fallback on fallback.city_id=c.id and fallback.name='Pune'
 cross join lateral (select 'osm:'||p.type||':'||p.id as source_key) k
 cross join lateral (select extensions.st_setsrid(extensions.st_makepoint(p.lng,p.lat),4326) as value) point
 left join lateral (
   select l.id from private.localities l where l.city_id=c.id and l.representative_point is not null
   and extensions.st_dwithin(l.representative_point::extensions.geography,point.value::extensions.geography,2000)
   order by extensions.st_distance(l.representative_point::extensions.geography,point.value::extensions.geography),l.id limit 1
 ) nearby on true
 where p.type in ('node','way','relation') and p.id>0 and length(btrim(p.name)) between 1 and 180
 and p.lng between 73.59 and 74.16 and p.lat between 18.35 and 18.76
 on conflict(source_key) do update set title=excluded.title,point=excluded.point
   where private.properties.is_demo=excluded.is_demo;
 get diagnostics result=row_count;
 if result<>jsonb_array_length(p_rows) then
   raise exception using errcode='22023',message='OSM property keys, scope or coordinates are invalid';
 end if;
 return result;
end
$$;

revoke all on function private.import_pg_places(jsonb,boolean) from public,anon,authenticated,service_role;

create function public.curation_pg_places(p_locality uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title,'locality_id',p.locality_id,
   'point',jsonb_build_array(extensions.st_x(p.point),extensions.st_y(p.point))) order by p.title),'[]')
 from (select p.id,p.title,p.locality_id,p.point from private.properties p
   join private.localities l on l.id=p.locality_id join private.cities c on c.id=l.city_id
   where private.is_curator(private.hunt_actor()) and p.locality_id=p_locality
     and c.slug='pune' and c.public_enabled and p.category='pg' and p.is_public
   order by p.title,p.id limit 150) p
$$;
revoke all on function public.curation_pg_places(uuid) from public,anon,authenticated,service_role;
grant execute on function public.curation_pg_places(uuid) to authenticated;
