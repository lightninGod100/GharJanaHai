-- Resolve source IDs without writes so STABLE callers can read this view.
create or replace view private.chrome_push_published_photo_inputs as
select l.id as listing_id, ib.platform, ib.photos, i.seen_at, l.first_seen_at
from private.chrome_push_inbox ib
join private.ingest_sources s on s.handle = ib.source_handle
join private.ingest_items i on i.source_id = s.id and i.external_id = ib.external_id
join lateral (
  select r.listing_id
  from private.share_requests r
  where r.id = i.share_request_id or r.ingest_item_id = i.id
  order by (r.id = i.share_request_id) desc nulls last
  limit 1
) request on true
join private.listings l on l.id = request.listing_id
where l.state = 'published' and l.is_test = false
  and case when jsonb_typeof(ib.photos) = 'array' then jsonb_array_length(ib.photos) > 0 else false end
  and not private.synthetic_capture(ib.source_handle, ib.platform, ib.canonical_url, ib.raw_text);

revoke all on private.chrome_push_published_photo_inputs from public, anon, authenticated, service_role;
