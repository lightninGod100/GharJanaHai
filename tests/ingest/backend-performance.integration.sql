\set ON_ERROR_STOP on
begin;

insert into auth.users (id, aud, role, email) values
  ('a1660000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'perf-dev@example.com'),
  ('a1660000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'perf-public@example.com');
insert into private.curator_roles values ('a1660000-0000-4000-8000-000000000001');

do $$
declare
  source uuid := public.ingest_chrome_source('fb_chrome_pune');
  url constant text := 'https://www.facebook.com/groups/pune/posts/918273645';
  item private.ingest_items;
begin
  insert into private.ingest_items (source_id, external_id, canonical_url, raw_text, text_hash, stage)
  values (source, 'perf-post', url, 'Ordinary rental', 'perf-text-hash', 'extracted') returning * into item;
  if (item.platform, item.is_synthetic, item.has_usable_url)
    is distinct from ('facebook'::text, false, true) then
    raise exception 'Incorrect initial analytics facts';
  end if;
  update private.ingest_items set stage = 'queued' where id = item.id;
  update private.ingest_items set raw_text = 'Capitalized [TEST]', canonical_url = null where id = item.id
  returning * into item;
  if (item.platform, item.is_synthetic, item.has_usable_url)
    is distinct from ('facebook'::text, true, false) then
    raise exception 'Incorrect analytics facts after a test marker and URL removal';
  end if;
  update private.ingest_items set raw_text = 'Go to EXAMPLE.INVALID' where id = item.id returning * into item;
  if not item.is_synthetic then raise exception 'Example host in raw text was missed'; end if;
  update private.ingest_items set raw_text = 'Ordinary rental', canonical_url = url where id = item.id;
end
$$;

insert into private.ingest_clusters (primary_phone_hash, last_posted_at) values ('perf-phone', now());

-- Exact matches must succeed without the fuzzy scan or a scan of contacts.
revoke select on private.ingest_text_fingerprints from gjh_ingest_writer;
revoke select (listing_id, source_url) on private.contact_paths from gjh_ingest_writer;
do $$
declare
  source uuid := public.ingest_chrome_source('fb_chrome_pune');
  url constant text := 'https://www.facebook.com/groups/pune/posts/918273645';
  probe constant text := 'This long text is eligible to enter the fuzzy fingerprint scan';
  result jsonb;
begin
  result := public.ingest_check_item(source, 'perf-post', url, 'perf-text-hash', probe, '{perf-phone}');
  if not result @> '{"duplicate":true,"reason":"external_id","phone_clusters_30d":1,"link_heal":null}' then
    raise exception 'External match changed: %', result;
  end if;
  result := public.ingest_check_item(source, 'perf-new', url, 'perf-text-hash', probe, '{perf-phone}');
  if not result @> '{"duplicate":true,"reason":"canonical_url","phone_clusters_30d":1,"link_heal":null}' then
    raise exception 'Canonical match changed: %', result;
  end if;
  result := public.ingest_check_item(source, 'perf-new', null, 'perf-text-hash', probe, '{perf-phone}');
  if not result @> '{"duplicate":true,"reason":"text_hash","phone_clusters_30d":1,"link_heal":null}' then
    raise exception 'Text hash match changed: %', result;
  end if;
end
$$;
grant select (listing_id, source_url) on private.contact_paths to gjh_ingest_writer;
grant select on private.ingest_text_fingerprints to gjh_ingest_writer;

insert into private.ingest_items (source_id, external_id, raw_text, seen_at, purge_after, stage)
values (public.ingest_chrome_source('fb_chrome_pune'), 'perf-expired', 'Expire this',
    now() - interval '8 days', now() - interval '1 day', 'queued');
insert into private.share_requests (owner_id, create_key, input_kind, preview, state, reason, ingest_item_id)
select 'a1660000-0000-4000-8000-000000000001', gen_random_uuid(), 'paste', '{}',
  'held', 'source_link_missing', id
from private.ingest_items where external_id = 'perf-expired';

do $$
declare
  plan json;
begin
  -- Verify index eligibility independent of the cost of scanning a tiny fixture.
  perform set_config('enable_seqscan', 'off', true);
  execute $query$explain (format json)
    update private.ingest_items set raw_text = null where raw_text is not null and purge_after <= now()
  $query$ into plan;
  if plan::text not like '%ingest_items_purge_pending_idx%' then raise exception 'Purge plan: %', plan; end if;
  execute $query$explain (format json)
    update private.share_requests r
    set state = 'dismissed', reviewed_at = i.seen_at + interval '7 days',
      reviewed_by = null, reason = 'source_link_hold_expired'
    from private.ingest_items i
    where r.state = 'held' and r.reason = 'source_link_missing' and r.ingest_item_id = i.id
      and i.seen_at <= now() - interval '7 days'
  $query$ into plan;
  if plan::text not like '%share_requests_held_link_idx%' then raise exception 'Hold expiry plan: %', plan; end if;
  perform set_config('enable_seqscan', 'on', true);

  perform public.ingest_purge_expired();
  perform private.expire_facebook_link_holds();
  if not exists (
    select 1 from private.ingest_items i join private.share_requests r on r.ingest_item_id = i.id
    where i.external_id = 'perf-expired' and i.raw_text is null and r.reason = 'source_link_hold_expired'
      and r.state = 'dismissed'
  ) or not exists (select 1 from private.ingest_items where external_id = 'perf-post' and raw_text is not null)
  then raise exception 'Cleanup affected the wrong records'; end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1660000-0000-4000-8000-000000000002', true);
do $$
begin
  begin
    perform public.dev_refresh_analytics();
    raise exception 'Non-dev analytics refresh succeeded';
  exception when insufficient_privilege then
    if sqlerrm <> 'Dev access required' then raise; end if;
  end;
end
$$;
reset role;

update private.analytics_snapshot set generated_at = '-infinity';
update private.channel_roi_snapshot set generated_at = '-infinity';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1660000-0000-4000-8000-000000000001', true);
do $$
begin
  if public.dev_refresh_analytics()->>'generated_at' is null then
    raise exception 'Dev refresh did not return an analytics snapshot';
  end if;
end
$$;
reset role;

do $$
begin
  if not exists (select 1 from private.analytics_snapshot where generated_at = now())
    or not exists (select 1 from private.channel_roi_snapshot where generated_at = now()) then
    raise exception 'Manual refresh did not update both snapshots';
  end if;
end
$$;

select set_config('test.dev_count_before', private.compute_city_summary()->0->>'live_count', true);
insert into private.properties (locality_id, title, point, precision, category, is_public, is_demo)
select l.id, 'Demo PG for city summary fixture', extensions.st_setsrid(extensions.st_makepoint(73.8, 18.5), 4326),
  'approx_area', 'pg', true, true
from private.localities l join private.cities c on c.id = l.city_id where c.slug = 'pune' limit 1;
select private.refresh_city_summary_cache();
do $$
declare
  live jsonb := private.compute_city_summary();
  cached jsonb := (select payload from private.city_summary_cache where singleton);
begin
  if public.city_summary() is distinct from live or
    (live->0->>'live_count')::integer <> current_setting('test.dev_count_before')::integer + 1 then
    raise exception 'Dev summary and public cache did not apply demo visibility';
  end if;
  perform set_config('test.city_summary_expected', cached::text, true);
end
$$;

select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$
begin
  if public.city_summary() is distinct from current_setting('test.city_summary_expected')::jsonb then
    raise exception 'Anonymous cached city summary differs';
  end if;
end
$$;
reset role;

delete from private.city_summary_cache;
set local role anon;
do $$
begin
  if public.city_summary() is distinct from current_setting('test.city_summary_expected')::jsonb then
    raise exception 'Empty-cache city summary fallback differs';
  end if;
end
$$;
reset role;

rollback;
