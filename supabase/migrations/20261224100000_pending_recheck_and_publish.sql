-- Keep the two-argument legacy recheck RPC available for existing callers.
create or replace function public.ingest_pending_recheck_batch(
  p_handle text default 'all', p_after uuid default null, p_limit integer default 25
)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]'::jsonb)
  from (
    select i.id, i.canonical_url, i.raw_text, i.posted_at, i.seen_at,
      i.flags || r.flags as flags, i.xmin::text || ':' || r.xmin::text as version,
      s.kind as source_kind, s.handle as source_handle,
      (s.kind = 'portal_search' and s.handle ~ '^(nobroker|magicbricks|nextflat|flatmate)_') as allow_date_estimate,
      (i.posted_at is not null and (
        s.kind in ('tg_channel', 'reddit_api') or
        (s.kind in ('chrome_push', 'wa_export') and r.preview->>'posted_on' is not null) or
        (s.kind = 'portal_search' and s.handle ~ '^(nextflat|rentmeup)_'
          and (r.preview->>'posted_on' is not null
            or i.posted_at < coalesce(run.started_at, i.seen_at) - interval '5 minutes'))
      )) as date_from_connector,
      (select max(case
          when charge->>'state' = 'zero' then 0
          when charge->>'state' = 'amount' and charge->>'amount_inr' ~ '^[0-9]{1,10}$'
            then (charge->>'amount_inr')::numeric end)
        from jsonb_array_elements(case when jsonb_typeof(r.preview->'charges') = 'array'
          then r.preview->'charges' else '[]'::jsonb end) charge
        where charge->>'type' = 'rent') as rent
    from private.ingest_items i
    join private.share_requests r on r.id = i.share_request_id and r.ingest_item_id = i.id
    join private.ingest_sources s on s.id = i.source_id
    left join private.ingest_runs run on run.id = i.run_id and run.source_id = s.id
    where i.stage = 'queued' and r.state = 'pending'
      and (p_handle is null or lower(p_handle) = 'all' or s.handle = p_handle)
      and (p_after is null or i.id > p_after)
    order by i.id
    limit (greatest(1, least(coalesce(p_limit, 25), 25)) + 1)
  ) candidate;
$$;

-- The service caller supplies a fresh source decision and runs moderation before
-- requesting publication. Lock and revalidate both rows before applying it.
create or replace function public.ingest_apply_pending_recheck(
  p_item uuid, p_version text, p_dismiss_reason text default null,
  p_posted_at timestamptz default null, p_rent integer default null
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
  request private.share_requests;
  source private.ingest_sources;
  item_version text;
  request_version text;
  new_flags text[];
  new_charges jsonb;
  publication jsonb;
begin
  select * into item from private.ingest_items where id = p_item for update;
  if not found or item.stage <> 'queued' or item.share_request_id is null then return null; end if;

  select * into request from private.share_requests
    where id = item.share_request_id and ingest_item_id = item.id for update;
  if not found or request.state <> 'pending' then return null; end if;

  select xmin::text into item_version from private.ingest_items where id = item.id;
  select xmin::text into request_version from private.share_requests where id = request.id;
  if p_version is distinct from (item_version || ':' || request_version)
    or not (item.flags || request.flags <@ array['broker','date_estimated','date_unconfirmed','removed_candidate',
      'source_unverified','different_destination','rent_unconfirmed','rent_on_request','moderation_unavailable'])
    or item.canonical_url is distinct from request.preview->>'source_url'
    or not coalesce(private.usable_post_url(item.canonical_url), false)
  then return null; end if;

  if p_dismiss_reason is not null then
    if p_dismiss_reason not in ('recheck_nobroker_junk','recheck_commercial','recheck_source_gone')
      or p_rent is not null or p_posted_at is not null then return null; end if;
    update private.share_requests set state = 'dismissed', reason = p_dismiss_reason,
      reviewed_at = now(), reviewed_by = null where id = request.id;
    update private.ingest_items set would_auto_publish = false, source_checked_at = now() where id = item.id;
    return 'dismissed';
  end if;

  if p_rent is null or p_rent not between 1000 and 500000 or item.locality_id is null
    or exists (select 1 from jsonb_array_elements(request.preview->'charges') charge
      where charge->>'type' = 'rent' and charge->>'state' = 'amount'
        and (charge->>'amount_inr')::integer > 500000)
  then return null; end if;

  select * into source from private.ingest_sources where id = item.source_id;
  if p_posted_at is null then
    if source.kind <> 'portal_search' or source.handle !~ '^(nobroker|magicbricks|nextflat|flatmate)_'
      or item.seen_at is null or item.seen_at not between now() - interval '7 days' and now()
    then return null; end if;
  elsif p_posted_at not between now() - interval '29 days' and now() then
    return null;
  end if;

  new_flags := array(select distinct flag from unnest(item.flags || request.flags) flag where flag = 'broker');
  if p_posted_at is null then new_flags := array_append(new_flags, 'date_estimated'); end if;

  select jsonb_build_array(coalesce(
      (jsonb_agg(charge order by ordinal) filter (
        where charge->>'type' = 'rent' and charge->>'state' = 'amount' and charge->>'due' = 'monthly'
          and charge->>'amount_inr' = p_rent::text
      ))->0,
      jsonb_build_object('type','rent','state','amount','amount_inr',p_rent,'due','monthly','first_payment_at_signing',false)
    )) || coalesce(jsonb_agg(charge order by ordinal) filter (where charge->>'type' <> 'rent'), '[]'::jsonb)
  into new_charges
  from jsonb_array_elements(request.preview->'charges') with ordinality as charges(charge, ordinal);

  begin
    update private.share_requests set flags = new_flags, preview = preview || jsonb_build_object(
      'charges', new_charges, 'posted_on', private.kolkata_day(p_posted_at)
    ) where id = request.id;
    update private.ingest_items set posted_at = p_posted_at, flags = new_flags, would_auto_publish = true,
      extraction = case when jsonb_typeof(extraction) = 'object' then jsonb_set(extraction, '{charges}', new_charges)
        else extraction end
    where id = item.id;

    -- A newly verified source satisfies the same freshness bypass as a healed link.
    publication := private.publish_screened_ingest(item.id, null, true);
    if publication->>'state' is distinct from 'approved' then
      raise sqlstate 'PT422' using message = 'Rechecked item did not pass publication gates';
    end if;
  exception when sqlstate 'PT422' then
    return null;
  end;
  return 'published';
end;
$$;

revoke all on function public.ingest_pending_recheck_batch(text, uuid, integer),
  public.ingest_apply_pending_recheck(uuid, text, text, timestamptz, integer)
from public, anon, authenticated, service_role;
grant execute on function public.ingest_pending_recheck_batch(text, uuid, integer),
  public.ingest_apply_pending_recheck(uuid, text, text, timestamptz, integer)
to service_role;
