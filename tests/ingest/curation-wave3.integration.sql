\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
values ('97fa7dc2-3ad8-427c-acdb-bb735ceed53e', 'wave3-fixture@example.com', '{}', '{}');
insert into private.curator_roles values ('97fa7dc2-3ad8-427c-acdb-bb735ceed53e');

insert into private.ingest_items (source_id, external_id, stage, seen_at, raw_text, flags, extraction)
select public.ingest_chrome_source('fb_chrome_pune'), fixture.external_id, fixture.stage,
  now() - fixture.age::interval, fixture.body, fixture.flags,
  jsonb_build_object('post_intent', 'rent_offer', 'locality', fixture.locality)
from (values
  ('wave3-sale', 'extracted', '1 day', '2 BHK flat for sale, maintenance paid monthly', array['sale_candidate'], null),
  ('wave3-mixed', 'extracted', '1 day', '2 BHK for sale; also available to flat-mates', array['sale_candidate'], null),
  ('wave3-marathi', 'extracted', '1 day', '2 BHK for sale or भाड्याने', array['sale_candidate'], null),
  ('wave3-no-text', 'extracted', '1 day', null, array['sale_candidate'], null),
  ('wave3-stale', 'extracted', '7 days', 'Flat for rent with no price', array['low_detail_no_rent'], null),
  ('wave3-fresh', 'extracted', '6 days', 'Flat available', array['low_detail_no_rent'], null),
  ('wave3-failed', 'failed', '8 days', 'Flat available', array['low_detail_no_rent'], null),
  ('wave3-new-area', 'extracted', '1 day', 'Flat for rent in Dattavadi', array['locality_unmatched'], 'Dattavadi, Pune, Maharashtra, India'),
  ('wave3-existing-area', 'extracted', '1 day', 'Flat for rent in Tathwade', array['locality_unmatched'], 'Tathwade'),
  ('wave3-old-area', 'extracted', '8 days', 'Flat for rent in Dattavadi', array['locality_unmatched'], 'Dattavadi'),
  ('wave3-multi-area', 'extracted', '1 day', 'Flat for rent in Navi Peth or Kasba Peth', array['locality_unmatched'], 'Navi Peth or Kasba Peth'),
  ('wave3-wide-area', 'extracted', '1 day', 'Flat for rent somewhere in Pune', array['locality_unmatched'], 'Pune')
) fixture(external_id, stage, age, body, flags, locality);

\ir ../../supabase/migrations/20261222140000_curation_wave3_pune_localities_and_incomplete.sql
\ir ../../supabase/migrations/20261222140000_curation_wave3_pune_localities_and_incomplete.sql

do $test$
declare
  actor constant uuid := '97fa7dc2-3ad8-427c-acdb-bb735ceed53e';
  visible_ids text[];
begin
  if not exists (select 1 from private.ingest_items
    where external_id = 'wave3-sale' and stage = 'rejected_intent' and 'sale_candidate' = any(flags))
  then raise exception 'Sale-only extract was not rejected'; end if;

  if (select count(*) from private.ingest_items where external_id in ('wave3-mixed', 'wave3-marathi', 'wave3-no-text')
    and stage = 'extracted') <> 3 then raise exception 'Ambiguous sale was reclassified'; end if;

  if not exists (select 1 from private.ingest_items where external_id = 'wave3-stale' and stage = 'extracted')
  then raise exception 'Stale sparse extract lost its analytics outcome'; end if;

  perform private.refresh_analytics();
  if not exists (select 1 from private.analytics_daily where metric = 'wasted' and reason = 'incomplete'
    and source = 'facebook' and city = 'pune' and day = private.kolkata_day(now() - interval '7 days') and value >= 1)
  then raise exception 'Stale sparse extract disappeared from analytics'; end if;
  if not exists (select 1 from private.analytics_daily where metric = 'wasted' and reason = 'rejected_intent'
    and source = 'facebook' and city = 'pune' and day = private.kolkata_day(now() - interval '1 day') and value >= 1)
  then raise exception 'Rejected sale was not counted in analytics'; end if;

  if (select count(*) from private.ingest_items i join private.localities l on l.id = i.locality_id
    where i.stage = 'extracted' and i.share_request_id is null and not i.would_auto_publish
      and i.point is null and 'locality_reprocess' = any(i.flags) and not ('locality_unmatched' = any(i.flags))
      and ((i.external_id = 'wave3-new-area' and l.name = 'Dattawadi')
        or (i.external_id = 'wave3-existing-area' and l.name = 'Tathawade'))) <> 2
  then raise exception 'Safe locality backfill was not applied'; end if;

  if exists (select 1 from private.ingest_items where external_id in ('wave3-old-area', 'wave3-multi-area', 'wave3-wide-area')
    and locality_id is not null) then raise exception 'Unsafe locality backfill'; end if;

  if (select count(*) from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = 'pune' and l.name = 'Tathawade' and cardinality(array_positions(l.aliases, 'Tathwade')) = 1) <> 1
  then raise exception 'Existing locality alias was not added idempotently'; end if;

  if not exists (select 1 from private.localities l join private.cities c on c.id = l.city_id
    where c.slug = 'pune' and l.name = 'Navi Peth' and extensions.st_srid(l.representative_point) = 4326
      and abs(extensions.st_x(l.representative_point) - 73.84415) < 0.0001
      and abs(extensions.st_y(l.representative_point) - 18.50927) < 0.0001)
  then raise exception 'Navi Peth representative point has the wrong SRID or coordinates'; end if;

  if has_function_privilege('anon', 'public.curator_incomplete_ingest(boolean)', 'execute')
  then raise exception 'Anonymous callers can execute the curator RPC'; end if;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select array_agg(row->>'id') into visible_ids
  from jsonb_array_elements(public.curator_incomplete_ingest()) row;
  reset role;

  if (select count(*) from private.ingest_items where external_id in ('wave3-fresh', 'wave3-failed', 'wave3-mixed')
    and coalesce(id::text = any(visible_ids), false)) <> 3 then raise exception 'Actionable rows were hidden'; end if;
  if exists (select 1 from private.ingest_items where external_id in ('wave3-sale', 'wave3-stale')
    and id::text = any(visible_ids)) then raise exception 'Sale or stale sparse row remains visible'; end if;
end
$test$;

rollback;
