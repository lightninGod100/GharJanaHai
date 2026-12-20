create function private.can_moderate_listing(p_listing uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_curator(auth.uid()) or (coalesce(private.current_user_is_test(),false) and exists(
    select 1 from private.listings where id=p_listing and is_test
  ));
$$;

revoke all on function private.can_moderate_listing(uuid) from public,anon,authenticated,service_role;

create or replace function public.dev_unpublish_listing(p_listing_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_moderate_listing(p_listing_id) then
    raise exception using errcode='42501',message='Curator access required';
  end if;
  perform private.hide_curated_listing(p_listing_id,'unpublished');
  return jsonb_build_object('ok',true,'id',p_listing_id);
end
$$;

create or replace function public.dev_listing_review_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode='42501',message='Dev access required'; end if;
  with findings as (
    select listing_id,source_url,final_url,checked_at,reason,revision from private.listing_reviews
      where reason<>'rental_detail_seen' and kept_at is null
    union all
    select listing_id,source_url,destination,checked_at,reason,revision from private.live_listing_checks
      where reason is not null and kept_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('listing_id',f.listing_id,'title',l.title,'reason',f.reason,
    'source_url',f.source_url,'final_url',f.final_url,'checked_at',f.checked_at,'revision',f.revision)
    order by f.checked_at desc,f.listing_id),'[]'::jsonb) into result
  from findings f join private.listings l on l.id=f.listing_id
  where l.state='published' and l.expires_at>now() and not l.is_demo
    and (l.is_test or private.is_curator(auth.uid()))
    and (f.source_url is null or exists (select 1 from private.contact_paths cp where cp.listing_id=l.id
      and cp.kind='source_url' and cp.source_url=f.source_url and cp.revoked_at is null and cp.verified_at is not null));
  return result;
end
$$;

create or replace function public.dev_keep_listing_review(p_listing_id uuid,p_revision uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_moderate_listing(p_listing_id) then raise exception using errcode='42501',message='Curator access required'; end if;
  update private.listing_reviews set kept_at=now(),kept_by=auth.uid()
  where listing_id=p_listing_id and revision=p_revision and kept_at is null and reason<>'rental_detail_seen';
  if found then return true; end if;
  update private.live_listing_checks set kept_at=now()
  where listing_id=p_listing_id and revision=p_revision and kept_at is null and reason is not null;
  return found;
end
$$;

create or replace function public.resolve_report(p_report uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); item private.listing_reports; owner_id uuid;
begin
 if coalesce(p_action,'') not in ('dismiss','taken','remove') then
   raise exception using errcode='22023',message='Unsupported report resolution';
 end if;
 select * into item from private.listing_reports where id=p_report;
 select l.owner_id into owner_id from private.listings l where l.id=item.listing_id for update;
 if item.id is null or actor is null or (owner_id is distinct from actor and not private.can_moderate_listing(item.listing_id)) then
   raise exception using errcode='PT404',message='Report unavailable for resolution';
 end if;
 if item.kind='claim' and p_action<>'dismiss' then
   raise exception using errcode='22023',message='Claims require verification and cannot transfer ownership';
 end if;
 update private.listing_reports set state=p_action,resolved_by=actor,resolved_at=now()
   where id=p_report and state='pending' returning * into item;
 if not found then raise exception using errcode='PT409',message='Report already resolved'; end if;
 if p_action in ('taken','remove') then
   perform private.hide_curated_listing(item.listing_id,case when p_action='taken' then 'taken' else 'unpublished' end);
 end if;
 return jsonb_build_object('id',p_report,'state',p_action);
end
$$;

create or replace function public.dev_listing_report_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode = '42501', message = 'Dev access required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', report.id, 'listing_id', report.listing_id, 'kind', report.kind, 'reason', report.reason,
    'title', listing.title, 'created_at', report.created_at,
    'listing_available', listing.state = 'published' and coalesce(listing.expires_at > now(), false)
  ) order by report.created_at desc, report.id), '[]'::jsonb) into result
  from private.listing_reports report join private.listings listing on listing.id = report.listing_id
  where report.state = 'pending' and (listing.is_test or private.is_curator(auth.uid()));
  return result;
end
$$;

revoke all on function public.dev_listing_report_queue() from public, anon, authenticated, service_role;
grant execute on function public.dev_listing_report_queue() to authenticated;

