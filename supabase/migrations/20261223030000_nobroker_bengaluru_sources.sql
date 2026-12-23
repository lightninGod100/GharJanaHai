-- Bengaluru NoBroker searches use the site's canonical Bangalore slugs.
with sources(handle, label, config, expected_daily) as (
  values
    ('nobroker_bengaluru', 'NoBroker Bengaluru Flats', jsonb_build_object(
      'url', 'https://www.nobroker.in/flats-for-rent-in-bangalore_bangalore',
      'access', 'Login required on NoBroker',
      'max_pages', 10
    ), 10),
    ('nobroker_pg_bengaluru', 'NoBroker Bengaluru PGs', jsonb_build_object(
      'url', 'https://www.nobroker.in/pg-in-bangalore_bangalore',
      'access', 'Login required on NoBroker',
      'max_pages', 1,
      'urls', jsonb_build_array(
        'https://www.nobroker.in/pg-in-koramangala_bangalore',
        'https://www.nobroker.in/pg-in-hsr_layout_bangalore',
        'https://www.nobroker.in/pg-in-whitefield_bangalore',
        'https://www.nobroker.in/pg-in-bellandur_bangalore',
        'https://www.nobroker.in/pg-in-indira_nagar_bangalore',
        'https://www.nobroker.in/pg-in-btm_layout_bangalore',
        'https://www.nobroker.in/pg-in-marathahalli_bangalore',
        'https://www.nobroker.in/pg-in-electronic_city_bangalore',
        'https://www.nobroker.in/pg-in-sarjapur_bangalore',
        'https://www.nobroker.in/pg-in-hebbal_bangalore',
        'https://www.nobroker.in/pg-in-j_p_nagar_bangalore',
        'https://www.nobroker.in/pg-in-yelahanka_bangalore'
      )
    ), 20)
)
insert into private.ingest_sources (city_id, kind, handle, label, config, enabled, cadence_minutes, expected_daily)
select city.id, 'portal_search', source.handle, source.label, source.config, true, 360, source.expected_daily
from private.cities city
cross join sources source
where city.slug = 'bengaluru'
on conflict (kind, handle) do nothing;

create or replace function public.ingest_pending_rechecks(p_handle text,p_after uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(candidate) order by candidate.id),'[]'::jsonb) from (
    select i.id,i.canonical_url,i.raw_text,i.posted_at,
      ('removed_candidate' = any(i.flags || request.flags)) as review_removal,
      (s.kind in ('tg_channel','reddit_api') or (s.handle='nextflat_pune' and i.posted_at < run.started_at - interval '5 minutes')) as date_from_connector,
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

-- A positive source probe can remove this single flag without approving or redating the request.
create or replace function public.ingest_clear_nobroker_removal(p_item uuid, p_source_url text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  item private.ingest_items;
begin
  select i.* into item from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
  where i.id = p_item and i.stage = 'queued' and i.canonical_url = p_source_url
    and s.enabled and s.paused_reason is null and s.handle in ('nobroker_pune', 'nobroker_pg_pune', 'nobroker_bengaluru', 'nobroker_pg_bengaluru')
    and p_source_url ~* '^https://((www|old|new)[.])?nobroker[.]in/'
    and coalesce(i.posted_at + interval '30 days', i.seen_at + interval '23 days') > now()
  for update of i;
  if not found then return false; end if;

  update private.share_requests r set flags = array_remove(r.flags, 'removed_candidate')
  where r.id = item.share_request_id and r.ingest_item_id = item.id and r.state = 'pending'
    and r.preview->>'source_url' = p_source_url and 'removed_candidate' = any(item.flags || r.flags)
    and item.flags || r.flags <@ array['removed_candidate','date_estimated','broker','rent_on_request'];
  if not found then return false; end if;

  update private.ingest_items set flags = array_remove(flags, 'removed_candidate'), source_checked_at = now()
  where id = item.id;
  return true;
end
$$;
revoke all on function public.ingest_clear_nobroker_removal(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.ingest_clear_nobroker_removal(uuid,text) to service_role;
