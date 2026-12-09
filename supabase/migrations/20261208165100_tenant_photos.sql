insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('tenant-listing-photos','tenant-listing-photos',true,400000,array['image/webp','image/jpeg'])
on conflict (id) do update set public=true,file_size_limit=400000,allowed_mime_types=array['image/webp','image/jpeg'];

create table private.room_photos (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null,
  owner_id uuid not null,
  state text not null default 'reserved' check(state in ('reserved','attached','withdrawn')),
  thumbnail_key text not null unique,
  detail_key text not null unique,
  thumbnail_hash text not null,
  detail_hash text not null,
  reserved_until timestamptz not null default now()+interval '90 seconds',
  cleanup_lease uuid,
  cleanup_until timestamptz,
  cleaned_at timestamptz
);
create unique index one_attached_room_photo on private.room_photos(listing_id) where state='attached';
alter table private.room_photos enable row level security;
revoke all on private.room_photos from public,anon,authenticated,service_role;

create function public.reserve_room_photo(p_listing uuid,p_thumbnail_hash text,p_detail_hash text,p_mime text,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 item private.room_photos;
 new_id uuid:=gen_random_uuid();
 ext text;
 acquired boolean:=false;
begin
 if not coalesce(p_consent,false) then raise exception using errcode='22023',message='Public photo permission required'; end if;
 if coalesce(p_thumbnail_hash,'')!~'^[0-9a-f]{64}$' or coalesce(p_detail_hash,'')!~'^[0-9a-f]{64}$'
   or coalesce(p_mime,'') not in ('image/jpeg','image/webp') then
   raise exception using errcode='22023',message='Invalid photo variants';
 end if;
 perform 1 from private.listings where id=p_listing and owner_id=actor and source_kind='tenant' for update;
 if not found or not exists(select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request')
 then raise exception using errcode='PT404',message='Active owned room required'; end if;

 select * into item from private.room_photos where listing_id=p_listing and thumbnail_hash=p_thumbnail_hash and detail_hash=p_detail_hash
 and (state='attached' or (state='reserved' and reserved_until>now())) order by reserved_until desc limit 1;
 if not found then
   ext:=case when p_mime='image/webp' then '.webp' else '.jpg' end;
   insert into private.room_photos(id,listing_id,owner_id,thumbnail_key,detail_key,thumbnail_hash,detail_hash)
   values(new_id,p_listing,actor,p_listing||'/'||new_id||'/thumb-'||p_thumbnail_hash||ext,
     p_listing||'/'||new_id||'/detail-'||p_detail_hash||ext,p_thumbnail_hash,p_detail_hash)
   returning * into item;
   acquired:=true;
 end if;
 return jsonb_build_object('id',item.id,'state',item.state,'acquired',acquired,'thumbnail_key',item.thumbnail_key,'detail_key',item.detail_key);
end
$$;

create function public.seal_room_photo(p_listing uuid,p_reservation uuid,p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare item private.room_photos;
begin
 perform 1 from private.listings where id=p_listing and owner_id=p_owner and source_kind='tenant' for update;
 if not found or not exists(select 1 from private.visible_vacancies where id=p_listing and contact_kind='tenant_request') then return false; end if;
 select * into item from private.room_photos where id=p_reservation and listing_id=p_listing for update;
 if not found or (item.state='reserved' and item.reserved_until<=now()) or item.state='withdrawn' then return false; end if;
 if item.state='attached' then return true; end if;
 update private.room_photos set state='withdrawn',reserved_until=now()
 where listing_id=p_listing and state='attached';
 update private.room_photos set state='attached' where id=p_reservation;
 return true;
end
$$;

create function public.withdraw_room_photo(p_listing uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor();
begin
 perform 1 from private.listings where id=p_listing and owner_id=actor and source_kind='tenant' for update;
 if not found then raise exception using errcode='PT404',message='Owned listing unavailable'; end if;
 update private.room_photos set reserved_until=case when state='attached' then now() else reserved_until end,state='withdrawn'
 where listing_id=p_listing and state in ('reserved','attached');
 return true;
end
$$;

create function private.takedown_room_media()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
   update private.room_photos set reserved_until=case when state='attached' then now() else reserved_until end,state='withdrawn'
   where listing_id=old.id and state in ('reserved','attached');
   return old;
 end if;
 if old.state='published' and new.state in ('unpublished','taken') then
   update private.room_photos set reserved_until=case when state='attached' then now() else reserved_until end,state='withdrawn'
   where listing_id=new.id and state in ('reserved','attached');
 end if;
 return new;
end
$$;
create trigger takedown_room_media after update of state or delete on private.listings for each row
execute function private.takedown_room_media();

create function public.claim_room_photo_cleanup(p_listing uuid,p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 batch jsonb;
 lease uuid:=gen_random_uuid();
begin
 perform 1 from private.listings where id=p_listing and owner_id=p_owner and source_kind='tenant' for update;
 if not found and not exists(select 1 from private.room_photos where listing_id=p_listing and owner_id=p_owner) then return null; end if;
 update private.room_photos set state='withdrawn'
 where listing_id=p_listing and state='reserved' and reserved_until<=now();
 with candidates as (
   select id from private.room_photos where listing_id=p_listing and state='withdrawn' and cleaned_at is null and reserved_until<=now()
   and (cleanup_until is null or cleanup_until<=now()) limit 20 for update skip locked
 ), pending as (
   update private.room_photos p set cleanup_lease=lease,cleanup_until=now()+interval '12 seconds'
   from candidates c where p.id=c.id returning p.thumbnail_key,p.detail_key
 )
 select coalesce(jsonb_agg(jsonb_build_array(thumbnail_key,detail_key)),'[]') into batch from pending;
 return jsonb_build_object('lease',lease,'batch',batch);
end
$$;

create function public.finish_room_photo_cleanup(p_listing uuid,p_owner uuid,p_lease uuid,p_success boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update private.room_photos set cleanup_lease=null,cleanup_until=null,cleaned_at=case when p_success then now() end
 where listing_id=p_listing and owner_id=p_owner and cleanup_lease=p_lease and state='withdrawn';
 return found;
end
$$;

create function public.listing_photos(p_ids uuid[])
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(p.listing_id::text,jsonb_build_object('thumbnail_key',p.thumbnail_key,'detail_key',p.detail_key)),'{}')
 from private.room_photos p join private.visible_vacancies v on v.id=p.listing_id
 where p.state='attached' and v.contact_kind='tenant_request' and cardinality(p_ids)<=250 and p.listing_id=any(p_ids)
$$;

revoke all on function private.takedown_room_media(),public.reserve_room_photo(uuid,text,text,text,boolean),
public.seal_room_photo(uuid,uuid,uuid),public.withdraw_room_photo(uuid),public.claim_room_photo_cleanup(uuid,uuid),
public.finish_room_photo_cleanup(uuid,uuid,uuid,boolean),public.listing_photos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.reserve_room_photo(uuid,text,text,text,boolean),public.withdraw_room_photo(uuid) to authenticated;
grant execute on function public.seal_room_photo(uuid,uuid,uuid),public.claim_room_photo_cleanup(uuid,uuid),
public.finish_room_photo_cleanup(uuid,uuid,uuid,boolean) to service_role;
grant execute on function public.listing_photos(uuid[]) to anon,authenticated;
