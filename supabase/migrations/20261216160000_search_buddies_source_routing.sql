alter table private.search_buddies
  add column if not exists source_url text check (source_url is null or private.usable_post_url(source_url)),
  add column if not exists source_label text;

do $$
declare
  old_check name;
begin
  for old_check in
    select conname from pg_constraint
    where conrelid = 'private.search_buddies'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%owner_id%' or pg_get_constraintdef(oid) like '%contact_channel%')
  loop
    execute format('alter table private.search_buddies drop constraint %I', old_check);
  end loop;
end
$$;

alter table private.search_buddies
  add constraint search_buddies_origin_check check (is_demo or owner_id is not null or source_url is not null),
  add constraint search_buddies_contact_check check (
    is_demo or source_url is not null or (contact_channel is not null and length(btrim(coalesce(contact_handle, ''))) > 0)
  );

create unique index if not exists search_buddies_active_source_url_idx
  on private.search_buddies (lower(rtrim(source_url, '/'))) where source_url is not null and state = 'active';

create or replace function private.buddy_card(b private.search_buddies, actor uuid, connection_state text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',b.id,'city_slug',b.city_slug,'display_name',b.display_name,'role_blurb',b.role_blurb,
    'preferred_areas',b.preferred_areas,'budget_min_inr',b.budget_min_inr,'budget_max_inr',b.budget_max_inr,
    'move_in',b.move_in,'tags',b.tags,'gender',b.gender,'is_demo',b.is_demo,'created_at',b.created_at,
    'is_owner',coalesce(b.owner_id=actor,false),'connection_state',connection_state,
    'source_url',b.source_url,'source_label',b.source_label)
$$;

create or replace function public.list_search_buddies(p_city text default 'pune')
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(private.buddy_card(b.card,actor.id,r.state) order by b.is_demo asc,b.created_at desc,b.id),'[]')
  from (
    select b as card,b.id,b.is_demo,b.created_at from private.search_buddies b
    where b.city_slug=p_city and b.state='active' and b.expires_at>now()
    order by b.is_demo asc,b.created_at desc,b.id
    limit 12
  ) b cross join (select private.hunt_actor() as id) actor
  left join private.buddy_connections r on r.buddy_id=b.id and r.requester_id=actor.id
$$;

grant execute on function public.list_search_buddies(text) to anon, authenticated;

create function public.upsert_ingested_buddy(p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  post_url text := p_input->>'source_url';
  areas text[];
  buddy_tags text[];
  min_budget integer;
  max_budget integer;
  buddy_gender private.gender;
  buddy_id uuid;
begin
  if jsonb_typeof(p_input) is distinct from 'object'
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
      budget_max_inr, move_in, tags, gender, source_url, source_label, expires_at
    ) values (
      null, false, coalesce(nullif(p_input->>'city_slug', ''), 'pune'),
      btrim(p_input->>'display_name'), btrim(p_input->>'role_blurb'), areas, min_budget,
      max_budget, btrim(p_input->>'move_in'), buddy_tags, buddy_gender,
      post_url, p_input->>'source_label', now() + interval '21 days'
    )
    on conflict (lower(rtrim(source_url, '/'))) where source_url is not null and state='active'
    do nothing returning id into buddy_id;
    if found then return jsonb_build_object('id', buddy_id, 'created', true); end if;
  end loop;
end
$$;

revoke all on function public.upsert_ingested_buddy(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.upsert_ingested_buddy(jsonb) to service_role;
