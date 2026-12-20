create function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or cardinality(item.flags) <> 0
    or item.share_request_id is null or item.posted_at is null or item.posted_at > now()
    or item.posted_at < now() - interval '13 days'
    or (p_rechecked_date is null and (not item.would_auto_publish or item.seen_at < now() - interval '15 minutes'))
    or (p_rechecked_date is not null and (p_rechecked_date > now() or p_rechecked_date < now() - interval '13 days'
      or private.kolkata_day(p_rechecked_date) <> private.kolkata_day(item.posted_at)))
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.enabled and source.paused_reason is null
    and source.kind in ('portal_search','reddit_api','tg_channel','wa_export','chrome_push');
  if not found then return null; end if;

  perform 1 from private.share_requests request where request.id=item.share_request_id
    and request.ingest_item_id=item.id and request.state='pending' and cardinality(request.flags)=0
    and request.preview->>'source_url'=item.canonical_url
    and (request.preview->>'posted_on')::date=private.kolkata_day(item.posted_at)
    and exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000)
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;

revoke all on function private.publish_screened_ingest(uuid,timestamptz) from public,anon,authenticated,service_role;

create or replace function public.ingest_auto_publish(p_item uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.publish_screened_ingest(p_item,null);
$$;

create function public.ingest_publish_rechecked(p_item uuid,p_seen_posted_at timestamptz)
returns jsonb language sql security definer set search_path = '' as $$
  select case when p_seen_posted_at is not null then private.publish_screened_ingest(p_item,p_seen_posted_at) end;
$$;

create function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      (s.kind in ('tg_channel','reddit_api') or (s.handle='nextflat_pune' and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
      (select min((charge->>'amount_inr')::integer) from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly') as rent
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    join private.share_requests request on request.id=i.share_request_id and request.ingest_item_id=i.id
    join private.ingest_runs run on run.id=i.run_id and run.source_id=i.source_id
    where s.handle=p_handle and s.enabled and s.paused_reason is null
      and i.stage='queued' and request.state='pending' and cardinality(i.flags)=0 and cardinality(request.flags)=0
      and i.posted_at between now()-interval '13 days' and now()
      and i.raw_text is not null and i.locality_id is not null and i.canonical_url=request.preview->>'source_url'
      and private.usable_post_url(i.canonical_url) and (p_after is null or i.id>p_after)
    order by i.id limit 8
  ) candidate;
$$;

revoke all on function public.ingest_publish_rechecked(uuid,timestamptz),public.ingest_pending_rechecks(text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.ingest_publish_rechecked(uuid,timestamptz),public.ingest_pending_rechecks(text,uuid) to service_role;

