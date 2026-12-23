-- Each portal uses its own spelling for the Bengaluru search.
with sources(handle, label, url, access, cadence_minutes, expected_daily) as (
  values
    ('magicbricks_bengaluru', 'MagicBricks Bengaluru Rentals',
      'https://www.magicbricks.com/property-for-rent/residential-real-estate?cityName=Bangalore&postedSince=1',
      'Public listing on MagicBricks', 360, 20),
    ('nextflat_bengaluru', 'NextFlat Bengaluru',
      'https://nextflat.in/flats/flats-in-bengaluru',
      'Public listing on NextFlat', 60, 40)
)
insert into private.ingest_sources (city_id, kind, handle, label, config, enabled, cadence_minutes, expected_daily)
select city.id, 'portal_search', source.handle, source.label,
  jsonb_build_object('url', source.url, 'access', source.access, 'max_pages', 10),
  true, source.cadence_minutes, source.expected_daily
from private.cities city
cross join sources source
where city.slug = 'bengaluru'
on conflict (kind, handle) do nothing;

create or replace function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      ('removed_candidate' = any(i.flags || request.flags)) as review_removal,
      (s.kind in ('tg_channel','reddit_api') or (s.handle in ('nextflat_pune', 'nextflat_bengaluru')
        and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
      (select min((charge->>'amount_inr')::integer) from jsonb_array_elements(request.preview->'charges') charge
        where charge->>'type'='rent' and charge->>'state'='amount' and charge->>'due'='monthly') as rent
    from private.ingest_items i join private.ingest_sources s on s.id=i.source_id
    join private.share_requests request on request.id=i.share_request_id and request.ingest_item_id=i.id
    join private.ingest_runs run on run.id=i.run_id and run.source_id=i.source_id
    where s.handle=p_handle and s.enabled and s.paused_reason is null
      and i.stage='queued' and request.state='pending'
      and ((cardinality(i.flags)=0 and cardinality(request.flags)=0
        and i.posted_at between now()-interval '29 days' and now())
      or (s.handle in ('nobroker_pune', 'nobroker_pg_pune', 'nobroker_bengaluru', 'nobroker_pg_bengaluru')
        and 'removed_candidate' = any(i.flags || request.flags)
        and i.flags || request.flags <@ array['removed_candidate','date_estimated','broker','rent_on_request']
        and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') > now()))
      and i.raw_text is not null and i.locality_id is not null and i.canonical_url=request.preview->>'source_url'
      and private.usable_post_url(i.canonical_url) and (p_after is null or i.id>p_after)
    order by i.id limit 8
  ) candidate;
$$;
