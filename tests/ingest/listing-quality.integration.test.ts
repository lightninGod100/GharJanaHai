import { expect, it } from 'vitest'
import { auth, rpc, testService } from '../import/fixtures'
import { query } from '../waitlist/fixtures'
import { reviewFixture } from '../discover/listing-review-fixture'

it('keeps automated publication and scanner writes private', async () => {
  const listing = reviewFixture()
  const curator = (await auth('CURATOR')).session.access_token
  let finalState: { state: string }[] | undefined
  try {
    for (const name of ['ingest_auto_publish', 'claim_live_listing_checks']) {
      const args = name === 'ingest_auto_publish' ? { p_item: listing.id } : { p_limit: 1 }
      expect((await rpc(name, args, curator)).data?.code).toBe('42501')
    }
    const service = testService()
    expect((await service.rpc('ingest_auto_publish', { p_item: listing.id })).data).toBeNull()
    expect((await rpc('ingest_publish_rechecked', { p_item: listing.id, p_seen_posted_at: new Date().toISOString() }, curator)).data?.code).toBe('42501')
    const lease = '40000000-0000-4000-8000-000000000001'
    query(`insert into private.live_listing_checks (listing_id, lease, lease_until)
      values ('${listing.id}','${lease}',now()+interval '5 minutes')`)
    const result = await service.rpc('finish_live_listing_check', {
      p_listing: listing.id, p_lease: lease, p_reason: 'suspicious_content', p_destination: null, p_retry: false,
    })
    expect(result.error).toBeNull()
    const reviews = await rpc('dev_listing_review_queue', { p_include_test: true }, curator)
    const check = reviews.data.find((row: { listing_id: string }) => row.listing_id === listing.id)
    expect(check).toMatchObject({ reason: 'suspicious_content' })
    expect((await rpc('dev_keep_listing_review', { p_listing_id: listing.id, p_revision: check.revision }, curator)).data).toBe(true)
  } finally { finalState = listing.remove() }
  expect(finalState).toEqual([{ state: 'published' }])
}, 90_000)

it('publishes a clean dated extraction and leaves flagged or stale records pending', () => {
  query(`do $test$
  declare
    actor uuid := (select user_id from private.curator_roles limit 1);
    source uuid := (select id from private.ingest_sources where handle='nextflat_pune');
    area private.localities := (select l from private.localities l join private.cities c on c.id=l.city_id
      where c.slug='pune' and l.representative_point is not null limit 1);
    post timestamptz;
    item uuid;
    request uuid;
    link text;
    result jsonb;
    flag text[];
    vacancy uuid;
  begin
    for scenario in 1..4 loop
      item := gen_random_uuid();
      request := gen_random_uuid();
      link := 'https://nextflat.in/listing/test-' || item;
      post := now()-case when scenario=3 then interval '16 days' else interval '3 days' end;
      flag := case when scenario=2 then array['scam'] else array[]::text[] end;
      insert into private.ingest_items(id,source_id,external_id,canonical_url,posted_at,stage,locality_id,flags,would_auto_publish)
      values(item,source,item::text,link,post,'queued',area.id,flag,true);
      insert into private.share_requests(id,owner_id,create_key,state,input_kind,ingest_item_id,flags,preview)
      values (request,actor,gen_random_uuid(),'pending','paste',item,flag,jsonb_build_object(
        'title','Synthetic quality gate', 'locality_id',area.id,'category','flat','rent_basis','flat',
        'point',jsonb_build_array(extensions.st_x(area.representative_point),extensions.st_y(area.representative_point)),
        'precision','approx_area','source_url',link,'posted_on',private.kolkata_day(post),
        'charges',jsonb_build_array(jsonb_build_object('type','rent','state','amount','due','monthly','amount_inr',15000))));
      update private.ingest_items set share_request_id=request where id=item;
      if scenario=4 then
        update private.ingest_items set seen_at=now()-interval '1 day', would_auto_publish=false where id=item;
        if public.ingest_auto_publish(item) is not null then raise exception 'Ordinary intake must not publish backlog'; end if;
        result := public.ingest_publish_rechecked(item,post);
      else
        result := public.ingest_auto_publish(item);
      end if;
      if scenario=1 or scenario=4 then
        if result->>'state' is distinct from 'approved' then raise exception 'Clean rental did not publish'; end if;
        vacancy := (result->>'listing_id')::uuid;
        if not exists(select 1 from private.listings where id=vacancy and state='published' and last_confirmed_at is null
          and posted_at=private.kolkata_day(post)::timestamp at time zone 'Asia/Kolkata') then
          raise exception 'Automatic publication changed freshness evidence';
        end if;
      elsif result is not null then raise exception 'Unsafe scenario published'; end if;
      delete from private.share_requests where id=request;
      delete from private.ingest_items where id=item;
      delete from private.listings where id=vacancy;
    end loop;
  end $test$`)
}, 60_000)
