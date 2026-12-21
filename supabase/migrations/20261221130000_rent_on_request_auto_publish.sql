create or replace function private.publish_screened_ingest(p_item uuid,p_rechecked_date timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  result jsonb;
  access_label text;
begin
  select * into item from private.ingest_items where id=p_item for update;
  if not found or item.stage <> 'queued' or not (item.flags <@ array['broker','date_estimated','rent_on_request'])
    or item.share_request_id is null
    or (p_rechecked_date is null and not item.would_auto_publish)
    or (item.posted_at is null and (p_rechecked_date is not null
      or not ('date_estimated' = any(item.flags)) or item.seen_at is null
      or item.seen_at > now() or item.seen_at < now() - interval '7 days'))
    or (item.posted_at is not null and (item.posted_at > now() or item.posted_at < now() - interval '29 days'))
    or (p_rechecked_date is not null and (p_rechecked_date > now() or p_rechecked_date < now() - interval '29 days'
      or private.kolkata_day(p_rechecked_date) <> private.kolkata_day(item.posted_at)))
    or item.locality_id is null or not coalesce(private.usable_post_url(item.canonical_url),false)
  then return null; end if;

  select coalesce(source.config->>'access',source.label) into access_label from private.ingest_sources source
  where source.id=item.source_id and source.paused_reason is null
    and (source.enabled or (item.run_id is null and p_rechecked_date is null and (
      (source.kind = 'chrome_push' and source.handle = 'fb_chrome_pune')
      or (source.kind = 'wa_export' and source.handle = 'wa_channel_pune')
      or (source.kind = 'reddit_api' and source.handle in ('PuneFlat_Flatmates', 'PuneClassifieds'))
    )))
    and source.kind in ('portal_search','reddit_api','tg_channel','wa_export','chrome_push');
  if not found then return null; end if;

  perform 1 from private.share_requests request where request.id=item.share_request_id
    and request.ingest_item_id=item.id and request.state='pending' and request.flags <@ array['broker','date_estimated','rent_on_request']
    and request.preview->>'source_url'=item.canonical_url
    and (p_rechecked_date is not null or item.posted_at is null or request.created_at >= now() - interval '15 minutes')
    and (request.preview->>'posted_on')::date is not distinct from private.kolkata_day(item.posted_at)
    and ('rent_on_request' = any(item.flags) or exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly'
        and (charge->>'amount_inr')::integer between 1000 and 500000))
  for update;
  if not found then return null; end if;

  begin
    result := private.review_share_implementation(item.share_request_id,'approve',jsonb_build_object(
      'kind','source_url','url',item.canonical_url,'access',access_label,'verified',true,
      'confirmed_on',case when item.posted_at is null then private.kolkata_day(item.seen_at) end),null);
  exception when sqlstate 'PT409' then
    return null;
  end;
  update private.ingest_items set stage='published',source_checked_at=now() where id=item.id;
  return result;
end
$$;
