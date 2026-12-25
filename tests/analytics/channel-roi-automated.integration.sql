\set ON_ERROR_STOP on
begin;

do $$
declare
  fixture record;
  source_id uuid;
  city_id uuid;
  roi jsonb;
begin
  select id into strict city_id from private.cities where slug = 'pune';
  insert into private.capture_channels (platform, channel_key, label)
  values ('reddit', 'roi_auto_fixture', 'Reddit capture label'),
         ('telegram', 'roi_auto_fixture', 'Telegram capture label');

  for fixture in select * from (values
    ('telegram', 'tg_channel', 'ROI_Auto_Fixture', null, 'Telegram source label'),
    ('nobroker', 'portal_search', 'ROI_Auto_NoBroker', 'https://www.nobroker.in/property/roi/detail', 'NoBroker source label'),
    ('magicbricks', 'portal_search', 'ROI_Auto_MagicBricks', 'https://www.magicbricks.com/propertyDetails/roi&id=4d423836343436333337', 'MagicBricks source label'),
    ('nextflat', 'portal_search', 'nextflat_ROI_Auto', null, 'NextFlat source label'),
    ('rentmeup', 'portal_search', 'rentmeup_ROI_Auto', null, 'RentMeUp source label'),
    ('reddit', 'reddit_api', 'ROI_Auto_Fixture', 'https://www.reddit.com/r/roi_auto_fixture/comments/123/room/', 'Reddit capture label')
  ) as fixtures(platform, kind, handle, url, label)
  loop
    insert into private.ingest_sources (kind, handle, city_id, label)
    values (fixture.kind, fixture.handle, city_id, case when fixture.platform = 'reddit' then 'Reddit source label' else fixture.label end)
    returning id into source_id;
    insert into private.ingest_items (source_id, external_id, canonical_url, stage)
    values (source_id, 'published', fixture.url, 'published'),
           (source_id, 'duplicate', fixture.url, 'duplicate'),
           (source_id, 'failed', fixture.url, 'failed');
  end loop;

  perform private.refresh_channel_roi();
  select payload into strict roi from private.channel_roi_snapshot where singleton;
  for fixture in select * from (values
    ('telegram', 'roi_auto_fixture', 'Telegram source label', 3),
    ('nobroker', 'roi_auto_nobroker', 'NoBroker source label', 0),
    ('magicbricks', 'roi_auto_magicbricks', 'MagicBricks source label', 0),
    ('nextflat', 'nextflat_roi_auto', 'NextFlat source label', 3),
    ('rentmeup', 'rentmeup_roi_auto', 'RentMeUp source label', 3),
    ('reddit', 'roi_auto_fixture', 'Reddit capture label', 0)
  ) as expected(platform, channel_key, label, linkless)
  loop
    if not (roi->'channels' @> jsonb_build_array(jsonb_build_object(
      'platform', fixture.platform, 'channel_key', fixture.channel_key, 'label', fixture.label
    ))) or not (roi->'rows' @> jsonb_build_array(jsonb_build_object(
      'day', private.kolkata_day(now()), 'city', 'pune', 'platform', fixture.platform, 'channel_key', fixture.channel_key,
      'scanned', 3, 'explore', 1, 'live_now', 0, 'needs_review', 0, 'processing', 0, 'failed', 1, 'wasted', 1,
      'other', 0, 'duplicate', 1, 'linkless', fixture.linkless, 'with_photos', 0, 'photo_eligible', 0,
      'last_captured_at', now(), 'waste_reasons', jsonb_build_object('duplicate', 1)
    ))) then
      raise exception 'Channel ROI fixture missing or incorrect for %: %', fixture.platform, roi;
    end if;
  end loop;

  if (select proowner::regrole::text from pg_proc where oid = 'private.refresh_channel_roi()'::regprocedure) <> 'postgres'
    or exists (select from unnest(array['anon', 'authenticated', 'service_role']) as role_name
               where has_function_privilege(role_name, 'private.refresh_channel_roi()', 'execute'))
  then raise exception 'Channel ROI refresh ownership or privileges changed'; end if;
end
$$;

rollback;
