-- Surface the source again after saving a lead so its owner can inspect or delete it.
create or replace function public.list_imports()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'input_kind',input_kind,'status',status,
    'title',review->>'title','saved_lead_id',saved_lead_id) order by updated_at desc),'[]')
  from private.imports where owner_id=private.hunt_actor()
$$;

-- Match only a known locality or its known aliases. A match is an approximate area.
create function public.import_place_candidates(p_city text,p_locality text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(candidate),'[]')
  from (
    select jsonb_build_object('name',l.name,'city',c.name,'precision','approx_area',
      'point',jsonb_build_array(extensions.st_x(l.representative_point),extensions.st_y(l.representative_point))) as candidate
    from private.localities l join private.cities c on c.id=l.city_id
    where c.slug='pune' and c.public_enabled and l.representative_point is not null
      and (nullif(btrim(p_city),'') is null or lower(btrim(p_city))=lower(c.name))
      and length(btrim(p_locality)) between 1 and 120
      and (lower(l.name)=lower(btrim(p_locality)) or exists (
        select 1 from unnest(l.aliases) a where lower(a)=lower(btrim(p_locality))
      ))
    order by l.name limit 3
  ) matches
$$;
revoke all on function public.import_place_candidates(text,text) from public,anon,authenticated,service_role;
grant execute on function public.import_place_candidates(text,text) to authenticated;
