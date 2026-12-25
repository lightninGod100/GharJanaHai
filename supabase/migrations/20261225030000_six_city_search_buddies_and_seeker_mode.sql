alter table private.search_buddies
  add column if not exists seeker_mode text not null default 'team_up'
    check (seeker_mode in ('team_up', 'room_seeker'));

create or replace function private.buddy_card(b private.search_buddies, actor uuid, connection_state text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',b.id,'city_slug',b.city_slug,'display_name',b.display_name,'role_blurb',b.role_blurb,
    'preferred_areas',b.preferred_areas,'budget_min_inr',b.budget_min_inr,'budget_max_inr',b.budget_max_inr,
    'move_in',b.move_in,'tags',b.tags,'gender',b.gender,'is_demo',b.is_demo,'created_at',b.created_at,
    'is_owner',coalesce(b.owner_id=actor,false),'connection_state',connection_state,
    'source_url',b.source_url,'source_label',b.source_label,'seeker_mode',b.seeker_mode)
$$;

drop function if exists public.list_search_buddies(text);

create or replace function public.list_search_buddies(p_city text default 'pune', p_mode text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  mode text := nullif(btrim(p_mode), '');
  actor uuid := private.hunt_actor();
begin
  if mode not in ('team_up', 'room_seeker') then
    raise exception using errcode = '22023', message = 'Invalid seeker mode';
  end if;

  return (
    select coalesce(jsonb_agg(private.buddy_card(b.card, actor, r.state)
      order by b.created_at desc, b.id desc), '[]'::jsonb)
    from (
      select b as card, b.id, b.created_at
      from private.search_buddies b
      join private.cities c on c.slug = b.city_slug and c.public_enabled
      where (p_city = 'all' or b.city_slug = p_city)
        and (mode is null or b.seeker_mode = mode)
        and b.state = 'active' and b.expires_at > now()
      order by b.created_at desc, b.id desc
      limit 120
    ) b
    left join private.buddy_connections r on r.buddy_id = b.id and r.requester_id = actor
  );
end
$$;

create or replace function public.post_search_buddy(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.hunt_actor();
  new_id uuid;
  mode text := coalesce(p_input->>'seeker_mode', 'team_up');
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if jsonb_typeof(p_input) is distinct from 'object' or
    (p_input-array['display_name','city_slug','role_blurb','preferred_areas','budget_min_inr','budget_max_inr',
      'move_in','tags','gender','contact_channel','contact_handle','seeker_mode']) <> '{}'::jsonb
  then raise exception using errcode='22023',message='Invalid buddy profile'; end if;

  if mode not in ('team_up', 'room_seeker')
    or exists (select from unnest(array['display_name','role_blurb','move_in','contact_handle']) k
       where jsonb_typeof(p_input->k) is distinct from 'string')
    or length(btrim(p_input->>'display_name')) not between 1 and 80
    or length(btrim(p_input->>'role_blurb')) not between 1 and 120
    or length(btrim(p_input->>'move_in')) not between 1 and 40
    or coalesce(p_input->>'contact_channel','') not in ('whatsapp','telegram','phone')
    or length(btrim(p_input->>'contact_handle')) not between 1 and 120
    or (p_input ? 'city_slug' and (jsonb_typeof(p_input->'city_slug')<>'string' or length(btrim(p_input->>'city_slug')) not between 1 and 40))
    or exists (select from unnest(array['budget_min_inr','budget_max_inr']) k where p_input->>k is not null
       and (jsonb_typeof(p_input->k)<>'number' or (p_input->>k) !~ '^[0-9]+$'))
  then raise exception using errcode='22023',message='Invalid buddy details'; end if;

  insert into private.search_buddies(owner_id,city_slug,display_name,role_blurb,preferred_areas,budget_min_inr,
    budget_max_inr,move_in,tags,gender,contact_channel,contact_handle,seeker_mode)
  values(actor,coalesce(btrim(p_input->>'city_slug'),'pune'),btrim(p_input->>'display_name'),btrim(p_input->>'role_blurb'),
    private.buddy_labels(p_input->'preferred_areas',1,6),(p_input->>'budget_min_inr')::integer,
    (p_input->>'budget_max_inr')::integer,btrim(p_input->>'move_in'),private.buddy_labels(coalesce(p_input->'tags','[]'),0,5),
    (p_input->>'gender')::private.gender,p_input->>'contact_channel',btrim(p_input->>'contact_handle'),mode)
  returning id into new_id;
  return jsonb_build_object('id',new_id);
end
$$;

create or replace function public.upsert_ingested_buddy(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  post_url text := p_input->>'source_url';
  mode text := coalesce(p_input->>'seeker_mode', 'room_seeker');
  areas text[];
  buddy_tags text[];
  min_budget integer;
  max_budget integer;
  buddy_gender private.gender;
  buddy_id uuid;
begin
  if jsonb_typeof(p_input) is distinct from 'object'
    or mode not in ('team_up', 'room_seeker')
    or not private.usable_post_url(post_url)
    or exists (
      select from (values ('display_name', 80), ('role_blurb', 140), ('move_in', 40)) v(field, max_length)
      where jsonb_typeof(p_input->v.field) is distinct from 'string'
        or length(btrim(p_input->>v.field)) not between 1 and v.max_length
    )
  then raise exception using errcode='22023', message='Invalid ingested buddy profile'; end if;

  areas := private.buddy_labels(p_input->'preferred_areas', 1, 6);
  buddy_tags := private.buddy_labels(coalesce(nullif(p_input->'tags', 'null'::jsonb), '[]'::jsonb), 0, 5);

  if exists (
    select from unnest(array['budget_min_inr', 'budget_max_inr']) v(field)
    where p_input->>v.field is not null
      and (jsonb_typeof(p_input->v.field) <> 'number' or p_input->>v.field !~ '^[0-9]+$')
  ) then raise exception using errcode='22023', message='Invalid buddy budget'; end if;

  min_budget := (p_input->>'budget_min_inr')::integer;
  max_budget := (p_input->>'budget_max_inr')::integer;
  if max_budget < min_budget then
    raise exception using errcode='22023', message='Invalid buddy budget range';
  end if;
  buddy_gender := (p_input->>'gender')::private.gender;

  loop
    select b.id into buddy_id from private.search_buddies b
    where b.state='active' and b.source_url is not null
      and lower(rtrim(b.source_url, '/'))=lower(rtrim(post_url, '/'));
    if found then return jsonb_build_object('id', buddy_id, 'created', false); end if;

    insert into private.search_buddies (
      owner_id, is_demo, city_slug, display_name, role_blurb, preferred_areas, budget_min_inr,
      budget_max_inr, move_in, tags, gender, source_url, source_label, expires_at, seeker_mode
    ) values (
      null, false, coalesce(nullif(p_input->>'city_slug', ''), 'pune'),
      btrim(p_input->>'display_name'), btrim(p_input->>'role_blurb'), areas, min_budget,
      max_budget, btrim(p_input->>'move_in'), buddy_tags, buddy_gender,
      post_url, p_input->>'source_label', now() + interval '21 days', mode
    )
    on conflict (lower(rtrim(source_url, '/'))) where source_url is not null and state='active'
    do nothing returning id into buddy_id;
    if found then return jsonb_build_object('id', buddy_id, 'created', true); end if;
  end loop;
end
$$;

alter function private.buddy_card(private.search_buddies,uuid,text) owner to postgres;
alter function public.list_search_buddies(text,text) owner to postgres;
alter function public.post_search_buddy(jsonb) owner to postgres;
alter function public.upsert_ingested_buddy(jsonb) owner to postgres;

revoke all on function private.buddy_card(private.search_buddies,uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.list_search_buddies(text,text) from public, anon, authenticated, service_role;
revoke all on function public.post_search_buddy(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.upsert_ingested_buddy(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.list_search_buddies(text,text) to anon, authenticated;
grant execute on function public.post_search_buddy(jsonb) to authenticated;
grant execute on function public.upsert_ingested_buddy(jsonb) to service_role;

-- Only use retained, clean extracts and labels from the source city's catalog.
-- Keep the intent pattern in sync with inferSeekerMode in ingest/normalize.ts.
with eligible as (
  select distinct on (lower(rtrim(i.canonical_url, '/')))
    i.canonical_url, i.raw_text, i.seen_at, i.purge_after, i.extraction, c.slug, c.name as city, l.name as locality
  from private.ingest_items i
  join private.ingest_sources s on s.id = i.source_id
  join private.cities c on c.id = s.city_id and c.public_enabled
  cross join lateral (
    select l.name
    from private.localities l
    where l.city_id = c.id and (
      l.id = i.locality_id
      or exists (
        select 1 from unnest(array_prepend(l.name, l.aliases)) as alias(label)
        where private.ingest_normalize_place(alias.label) <> ''
          and private.ingest_normalize_place(alias.label) = private.ingest_normalize_place(i.extraction->>'locality')
      )
    )
    order by (l.id is not distinct from i.locality_id) desc,
      (private.ingest_normalize_place(l.name) = private.ingest_normalize_place(i.extraction->>'locality')) desc nulls last,
      l.name, l.id
    limit 1
  ) l
  where i.stage = 'rejected_intent' and i.extraction->>'post_intent' = 'wanted_seeker'
    and i.flags = '{}'::text[] and i.canonical_url is not null and i.purge_after > now()
    and i.source_gone_at is null
    and coalesce(i.raw_text, '') !~* 'join[[:space:]]+on[[:space:]]+below|जॉइन[[:space:]]+करा|telegram[[:space:]]+link|t[.]me/(joinchat/|[+])'
    and i.canonical_url !~* 't[.]me/(joinchat/|[+])'
    and not exists (
      select from private.search_buddies b where b.source_url is not null
        and lower(rtrim(b.source_url, '/')) = lower(rtrim(i.canonical_url, '/'))
    )
  order by lower(rtrim(i.canonical_url, '/')), i.seen_at desc, i.id desc
)
insert into private.search_buddies (city_slug, display_name, role_blurb, preferred_areas,
  budget_max_inr, move_in, tags, gender, source_url, source_label, seeker_mode, created_at, expires_at)
select e.slug,
  case profile.gender when 'female' then 'Female seeker' when 'male' then 'Male seeker' else e.city || ' renter' end,
  left(case mode when 'team_up' then 'Looking to house-hunt in ' else 'Looking for a room or flat in ' end || e.locality, 140),
  array[e.locality], budget.amount,
  case when e.extraction->>'available_on' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    then e.extraction->>'available_on' else 'Flexible' end,
  array_remove(array[
    case profile.household->>'furnishing' when 'furnished' then 'Furnished' when 'semi_furnished' then 'Semi-furnished'
      when 'unfurnished' then 'Unfurnished' end,
    case when profile.household->>'diet' = 'veg_only' then 'Veg only' end,
    case profile.household->>'vibe' when 'peaceful' then 'Peaceful' when 'balanced' then 'Balanced' when 'social' then 'Social' end,
    case when profile.household->'no_smoking' = 'true'::jsonb then 'Non-smoker' end
  ], null),
  profile.gender, e.canonical_url, 'Social media post', mode, e.seen_at, least(e.purge_after, now() + interval '21 days')
from eligible e
cross join lateral (
  select case when e.raw_text ~* '(^|[^a-z0-9_])(team(?:ing)?[ -]+up|(?:(?:house|flat|apartment)[ -]+)?hunt(?:ing)?[ -]+together|(?:look(?:ing)?[ -]+for|search(?:ing)?[ -]+for|find(?:ing)?|rent(?:ing)?|shar(?:e|ing)|split(?:ting)?)[ -]+(?:an?[ -]+)?(?:[23][ -]*bhk|flat|house)[ -]+together)([^a-z0-9_]|$)' then 'team_up' else 'room_seeker' end as mode,
    e.extraction->'household' as household,
    case when e.extraction#>>'{household,gender}' in ('female','male','any')
      then (e.extraction#>>'{household,gender}')::private.gender end as gender
) profile
left join lateral (
  select case
    when charge->>'state' = 'zero' then 0
    when charge->>'amount_inr' ~ '^[0-9]{1,9}$' then (charge->>'amount_inr')::integer
  end as amount
  from jsonb_array_elements(case when jsonb_typeof(e.extraction->'charges') = 'array'
    then e.extraction->'charges' else '[]'::jsonb end) as charges(charge)
  where charge->>'type' = 'rent' and charge->>'state' in ('amount', 'zero')
  limit 1
) budget on true
on conflict (lower(rtrim(source_url, '/'))) where source_url is not null and state = 'active'
do nothing;
