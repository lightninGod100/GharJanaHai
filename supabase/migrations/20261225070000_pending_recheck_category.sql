-- Include the stored category when corroborating a pending listing’s rent.
create or replace function public.ingest_pending_recheck_batch(
  p_handle text default 'all', p_after uuid default null, p_limit integer default 25
)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id), '[]'::jsonb)
  from (
    select i.id, i.canonical_url, i.raw_text, i.posted_at, i.seen_at,
      i.flags || r.flags as flags, i.xmin::text || ':' || r.xmin::text as version,
      s.kind as source_kind, s.handle as source_handle,
      r.preview->>'category' as category,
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
