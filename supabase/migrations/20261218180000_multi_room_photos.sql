alter table private.room_photos
  add column if not exists position smallint not null default 0 check (position >= 0 and position < 4);

drop index if exists private.one_attached_room_photo;
create unique index if not exists room_photos_listing_position_attached
  on private.room_photos (listing_id, position) where state = 'attached';

drop function if exists public.reserve_room_photo(uuid,text,text,text,boolean);
drop function if exists public.seal_room_photo(uuid,uuid,uuid);

create function public.reserve_room_photo(p_listing uuid,p_thumbnail_hash text,p_detail_hash text,p_mime text,p_consent boolean,p_position smallint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 item private.room_photos;
 new_id uuid:=gen_random_uuid();
 ext text;
 acquired boolean:=false;
begin
 if p_position is null or p_position not between 0 and 3 then raise exception using errcode='22023',message='Invalid photo position'; end if;
 if not coalesce(p_consent,false) then raise exception using errcode='22023',message='Public photo permission required'; end if;
 if coalesce(p_thumbnail_hash,'')!~'^[0-9a-f]{64}$' or coalesce(p_detail_hash,'')!~'^[0-9a-f]{64}$'
   or coalesce(p_mime,'') not in ('image/jpeg','image/webp') then
   raise exception using errcode='22023',message='Invalid photo variants';
 end if;
 perform 1 from private.listings where id=p_listing and owner_id=actor and source_kind='tenant' for update;
 if not found or not exists(select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request')
 then raise exception using errcode='PT404',message='Active owned room required'; end if;

 select * into item from private.room_photos where listing_id=p_listing and position=p_position and thumbnail_hash=p_thumbnail_hash and detail_hash=p_detail_hash
 and (state='attached' or (state='reserved' and reserved_until>now())) order by reserved_until desc limit 1;
 if not found then
   ext:=case when p_mime='image/webp' then '.webp' else '.jpg' end;
   insert into private.room_photos(id,listing_id,owner_id,thumbnail_key,detail_key,thumbnail_hash,detail_hash,position)
   values(new_id,p_listing,actor,p_listing||'/'||new_id||'/thumb-'||p_thumbnail_hash||ext,
     p_listing||'/'||new_id||'/detail-'||p_detail_hash||ext,p_thumbnail_hash,p_detail_hash,p_position)
   returning * into item;
   acquired:=true;
 end if;
 return jsonb_build_object('id',item.id,'state',item.state,'acquired',acquired,'thumbnail_key',item.thumbnail_key,'detail_key',item.detail_key);
end
$$;

create function public.seal_room_photo(p_listing uuid,p_reservation uuid,p_owner uuid,p_position smallint default 0)
returns boolean language plpgsql security definer set search_path='' as $$
declare item private.room_photos;
begin
 if p_position is null or p_position not between 0 and 3 then raise exception using errcode='22023',message='Invalid photo position'; end if;
 perform 1 from private.listings where id=p_listing and owner_id=p_owner and source_kind='tenant' for update;
 if not found or not exists(select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request') then return false; end if;
 select * into item from private.room_photos where id=p_reservation and listing_id=p_listing and owner_id=p_owner and position=p_position for update;
 if not found or (item.state='reserved' and item.reserved_until<=now()) or item.state='withdrawn' then return false; end if;
 if item.state='attached' then return true; end if;
 update private.room_photos set state='withdrawn',reserved_until=now()
 where listing_id=p_listing and position=p_position and state='attached';
 update private.room_photos set state='attached' where id=p_reservation;
 return true;
end
$$;

revoke all on function public.reserve_room_photo(uuid,text,text,text,boolean,smallint),
  public.seal_room_photo(uuid,uuid,uuid,smallint) from public,anon,authenticated,service_role;
grant execute on function public.reserve_room_photo(uuid,text,text,text,boolean,smallint) to authenticated;
grant execute on function public.seal_room_photo(uuid,uuid,uuid,smallint) to service_role;

create or replace function public.listing_photos(p_ids uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(listing_id::text,jsonb_build_object(
    'thumbnail_key',gallery->0->'thumbnail_key',
    'detail_key',gallery->0->'detail_key',
    'gallery',gallery
  )),'{}')
  from (
    select p.listing_id,jsonb_agg(jsonb_build_object(
      'thumbnail_key',p.thumbnail_key,'detail_key',p.detail_key,'position',p.position
    ) order by p.position) as gallery
    from private.room_photos p join private.visible_vacancies v on v.id=p.listing_id
    where p.state='attached' and p.moderation_status='approved'
      and cardinality(p_ids)<=250 and p.listing_id=any(p_ids)
    group by p.listing_id
  ) photos
$$;

grant select (position) on private.room_photos to gjh_catalog_reader;

create or replace function private.catalog_card(entry private.catalog_entries)
returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object(
  'kind', entry.kind, 'id', entry.id, 'title', entry.title, 'category', entry.category,
  'point', jsonb_build_array(extensions.st_x(entry.point), extensions.st_y(entry.point)),
  'precision', entry.precision, 'locality', entry.locality,
  'rent_inr', entry.rent_inr, 'rent_basis', entry.rent_basis,
  'is_demo', entry.is_demo, 'is_broker', entry.is_broker, 'sort_at', entry.sort_at,
  'source_url', entry.source_url,
  'cost_complete', private.catalog_cost_complete(entry),
  'contact_kind', entry.contact_kind, 'bhk', entry.bhk, 'pg_sharing', entry.pg_sharing,
  'gender', entry.gender, 'furnishing', entry.furnishing, 'available_on', entry.available_on,
  'diet', entry.diet, 'no_smoking', entry.no_smoking, 'no_alcohol', entry.no_alcohol,
  'attached_washroom', entry.attached_washroom, 'vibe', entry.vibe,
  'posted_at', entry.posted_at, 'bumped_at', entry.bumped_at, 'last_confirmed_at', entry.last_confirmed_at,
    'charges', case when entry.kind = 'vacancy' then coalesce((
      select jsonb_agg(jsonb_build_object(
        'type', c.type, 'amount_inr', c.amount_inr, 'state', c.state, 'due', c.due,
        'multiplier_months', c.multiplier_months, 'multiplier_basis', c.multiplier_basis,
        'first_payment_at_signing', c.first_payment_at_signing
      ) order by c.type, c.due, c.id)
      from private.listing_charges as c where c.listing_id = entry.id
    ), '[]') else '[]'::jsonb end,
    'thumbnail_key', case when entry.kind = 'vacancy' then (
      select p.thumbnail_key from private.room_photos p where p.listing_id = entry.id and p.state = 'attached' and p.moderation_status = 'approved'
      order by p.position limit 1
    ) end
)
$$;
