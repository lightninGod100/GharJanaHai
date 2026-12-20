create or replace function public.resolve_report(p_report uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); item private.listing_reports; owner_id uuid;
begin
 if coalesce(p_action,'') not in ('dismiss','taken','remove') then
   raise exception using errcode='22023',message='Unsupported report resolution';
 end if;
 select * into item from private.listing_reports where id=p_report;
 select l.owner_id into owner_id from private.listings l where l.id=item.listing_id for update;
 if item.id is null or actor is null or (owner_id is distinct from actor and not private.is_curator(actor) and not public.is_dev_user()) then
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

create function public.dev_listing_report_queue()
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
  where report.state = 'pending';
  return result;
end
$$;

revoke all on function public.dev_listing_report_queue() from public, anon, authenticated, service_role;
grant execute on function public.dev_listing_report_queue() to authenticated;

