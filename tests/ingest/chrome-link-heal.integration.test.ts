import { it } from 'vitest'
import { query } from '../waitlist/fixtures'

it('upgrades the inbox and heals a Facebook repeat capture in place', () => {
  query(`do $test$
  declare
    actor uuid := (select user_id from private.curator_roles limit 1);
    source uuid := (select id from private.ingest_sources where handle='fb_chrome_pune');
    area private.localities := (select l from private.localities l join private.cities c on c.id=l.city_id
      where c.slug='pune' and l.representative_point is not null limit 1);
    post timestamptz := now() - interval '3 days';
    request uuid;
    item uuid;
    before_id uuid;
    link text;
    prior_link text;
    external_key text;
    old_key text;
    content_hash text;
    result jsonb;
    payload jsonb;
    fixture_flags text[];
  begin
    for scenario in 1..4 loop
      item := gen_random_uuid();
      request := case when scenario = 4 then null else gen_random_uuid() end;
      external_key := 'pfbid' || replace(item::text, '-', '');
      old_key := case when scenario in (2, 3) then external_key else 'capture:' || item end;
      link := 'https://www.facebook.com/groups/pune/posts/' || external_key;
      content_hash := encode(sha256(convert_to(item::text, 'UTF8')), 'hex');
      prior_link := case when scenario = 3 then
        'https://www.facebook.com/groups/other/posts/' || external_key end;
      fixture_flags := case scenario when 2 then array['source_link_missing','rent_unconfirmed']
        when 3 then '{}'::text[] when 4 then array['source_link_missing','locality_unmatched']
        else array['source_link_missing'] end;

      insert into private.chrome_push_inbox(source_handle,platform,external_id,canonical_url,raw_text,state,attempts)
      values('fb_chrome_pune','facebook',old_key,prior_link,item::text,'processing',1) returning id into before_id;
      payload := jsonb_build_object('source_handle','fb_chrome_pune','platform','facebook',
        'external_id',external_key,'canonical_url',link,'raw_text',item::text);
      result := public.enqueue_chrome_push_batch(jsonb_build_array(payload - 'canonical_url', payload, payload));
      if (result->>'enqueued')::int <> (case when scenario = 3 then 0 else 1 end) then
        raise exception 'Unexpected enqueue outcome in scenario %: %', scenario, result;
      end if;
      if scenario <> 3 and not exists (select 1 from private.chrome_push_inbox where external_id=external_key
        and canonical_url=link and state='pending' and id<>before_id) then
        raise exception 'Recovered capture did not become claimable';
      end if;
      if scenario = 2 and public.finish_chrome_push_item(before_id,'done',null,1) then
        raise exception 'Old inbox claim consumed the recovered capture';
      end if;

      insert into private.ingest_items(id,source_id,external_id,canonical_url,posted_at,stage,locality_id,flags,text_hash,raw_text)
      values(item,source,old_key,prior_link,post,case when scenario=4 then 'extracted' else 'queued' end,
        area.id,fixture_flags,content_hash,item::text);
      if request is not null then
        insert into private.share_requests(id,owner_id,create_key,state,input_kind,ingest_item_id,flags,preview,created_at)
        values (request,actor,gen_random_uuid(),'pending','paste',item,fixture_flags,jsonb_build_object(
          'title','Synthetic Facebook link recovery', 'locality_id',area.id,'category','flat','rent_basis','flat',
          'point',jsonb_build_array(extensions.st_x(area.representative_point),extensions.st_y(area.representative_point)),
          'precision','approx_area','source_url',prior_link,'posted_on',private.kolkata_day(post),
          'charges',jsonb_build_array(jsonb_build_object('type','rent','state','amount','due','monthly','amount_inr',15000))),
          now() - interval '1 day');
        update private.ingest_items set share_request_id=request where id=item;
      end if;

      result := public.ingest_check_item(source,external_key,link,content_hash,null,'{}');
      if result->>'duplicate' is distinct from 'true' or (result->'link_heal'->>'id') is distinct from
        (case when scenario <> 3 then item::text end) then
        raise exception 'Unexpected duplicate match in scenario %: %', scenario, result;
      end if;
      payload := payload || jsonb_build_object('existing_id',item,'source_id',source,
        'text_hash',content_hash,'would_auto_publish',true);
      if scenario = 1 then
        result := public.ingest_save_item(payload || jsonb_build_object('stage','queued','chrome_link_heal',true));
        if result->'link_heal'->>'id' is distinct from item::text then
          raise exception 'The save-time duplicate check did not detect a recoverable link';
        end if;
      end if;
      result := public.ingest_heal_chrome_link(payload);
      if result->>'stage' is distinct from
        (case scenario when 1 then 'published' when 2 then 'queued' when 3 then 'duplicate' else 'extracted' end) then
        raise exception 'Unexpected heal outcome in scenario %: %', scenario, result;
      end if;
      if not exists (select 1 from private.ingest_items where id=item and external_id=external_key
        and canonical_url=coalesce(prior_link,link) and flags=array_remove(fixture_flags, 'source_link_missing')) then
        raise exception 'The existing item did not retain the intended link and flags';
      end if;
      if request is not null and not exists (select 1 from private.share_requests where id=request
        and preview->>'source_url'=coalesce(prior_link,link) and not ('source_link_missing'=any(share_requests.flags))
        and state=case when scenario=1 then 'approved' else 'pending' end) then
        raise exception 'Curator request did not match the healed item in scenario %', scenario;
      end if;
      if scenario = 1 and not exists (
        select 1 from private.listings where id=(result->>'listing_id')::uuid and state='published'
      ) then raise exception 'The healed item did not create a published listing'; end if;
      delete from private.share_requests where id=request;
      delete from private.ingest_items where id=item;
      delete from private.chrome_push_inbox where source_handle='fb_chrome_pune' and external_id in (old_key,external_key);
      delete from private.listings where id=(result->>'listing_id')::uuid;
    end loop;
  end $test$`)
}, 60_000)
