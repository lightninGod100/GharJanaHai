\set ON_ERROR_STOP on
begin;
set local time zone 'UTC';

do $test$
declare
  actor uuid := gen_random_uuid();
  locality uuid := md5('pune:default-locality')::uuid;
  source uuid := (select id from private.ingest_sources where handle = 'reddit_chrome_pune');
  today date := (now() at time zone 'Asia/Kolkata')::date;
  midnight timestamptz := today::timestamp at time zone 'Asia/Kolkata';
  recent_post timestamptz := midnight - interval '2 days' + interval '4 hours';
  seen_time timestamptz := midnight - interval '2 days' + interval '6 hours';
  preview jsonb := jsonb_build_object(
    'title', 'Synthetic approval clock', 'category', 'flat', 'locality_id', locality,
    'point', jsonb_build_array(73.94, 18.55), 'rent_basis', 'flat', 'charges', '[]'::jsonb);
  scenario record;
  request_id uuid;
  item_id uuid;
  url text;
  flags text[];
  evidence jsonb;
  result jsonb;
begin
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  values (actor, actor || '@example.invalid', '{}', '{}');
  insert into private.curator_roles (user_id) values (actor);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);

  for scenario in
    select * from (values
      ('undated with null',           null,                         '{"confirmed_on":null}'::jsonb, midnight + interval '23 days', midnight, false),
      ('old with null',               midnight - interval '30 days', '{"confirmed_on":null}',       midnight + interval '30 days', midnight, false),
      ('recent with null',            recent_post,                  '{"confirmed_on":null}',        recent_post + interval '30 days', null, false),
      ('undated with omitted date',   null,                         '{}',                          midnight + interval '23 days', midnight, false),
      ('old with omitted date',       midnight - interval '30 days', '{}',                          midnight + interval '30 days', midnight, false),
      ('undated stale confirmation',  null,                         jsonb_build_object('confirmed_on', today - 8), null, null, false),
      ('dated stale confirmation',    midnight - interval '30 days', jsonb_build_object('confirmed_on', today - 30), null, null, false),
      ('future confirmation',        recent_post,                  jsonb_build_object('confirmed_on', today + 1), null, null, false),
      ('future post',                 midnight + interval '1 day',  '{"confirmed_on":null}',        null, null, false),
      ('automated undated',           null,                         '{}',                          midnight + interval '21 days', midnight - interval '2 days', true),
      ('automated recent',            recent_post,                  '{}',                          recent_post + interval '30 days', null, true)
    ) cases(label, posted_at, confirmation, expiry, confirmed_at, automated)
  loop
    request_id := gen_random_uuid();
    url := 'https://www.reddit.com/r/pune/comments/' || replace(request_id::text, '-', '') || '/synthetic/';
    flags := case when scenario.posted_at is null then array['date_estimated','rent_on_request']
                  else array['rent_on_request'] end;

    insert into private.ingest_items
      (source_id, external_id, canonical_url, posted_at, seen_at, stage, locality_id, flags, would_auto_publish)
    values (source, request_id::text, url, scenario.posted_at, seen_time, 'queued', locality, flags, scenario.automated)
    returning id into item_id;
    insert into private.share_requests (id, owner_id, create_key, input_kind, state, ingest_item_id, preview, flags)
    values (request_id, actor, gen_random_uuid(), 'paste', 'pending', item_id,
      preview || jsonb_build_object('source_url', url, 'posted_on', private.kolkata_day(scenario.posted_at)), flags);
    update private.ingest_items set share_request_id = request_id where id = item_id;

    if scenario.automated then
      result := public.ingest_auto_publish(item_id);
    else
      evidence := jsonb_build_object('kind', 'source_url', 'url', url, 'verified', true) || scenario.confirmation;
      begin
        result := public.review_share(request_id, 'approve', evidence);
        if scenario.expiry is null then raise exception '% was accepted', scenario.label; end if;
      exception when sqlstate '22023' then
        if scenario.expiry is not null or sqlerrm <> 'Supply a recent, dated availability confirmation' then
          raise;
        end if;
        if not exists (select 1 from private.share_requests where id = request_id and state = 'pending' and listing_id is null)
          then raise exception '% changed the pending request', scenario.label; end if;
        continue;
      end;
    end if;

    if result->>'state' is distinct from 'approved'
      or (result->>'expires_at')::timestamptz is distinct from scenario.expiry
      or not exists (
        select 1 from private.listings
        where id = (result->>'listing_id')::uuid
          and posted_at is not distinct from scenario.posted_at
          and last_confirmed_at is not distinct from scenario.confirmed_at
          and expires_at = scenario.expiry
      )
    then raise exception '% used the wrong publication dates: %', scenario.label, result; end if;
  end loop;
end
$test$;

rollback;
