
create or replace function public.curator_review_room_post(p_id uuid, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'publish', 'unpublish') then
    raise exception using errcode = '22023', message = 'Invalid review decision';
  end if;

  update private.listings l
  set state = case p_decision
        when 'reject' then 'rejected'
        when 'unpublish' then 'unpublished'
        else 'published'
      end,
      posted_at = case p_decision
        when 'approve' then now()
        when 'publish' then coalesce(l.posted_at, now())
        else l.posted_at
      end,
      last_confirmed_at = case when p_decision in ('approve', 'publish') then now() else l.last_confirmed_at end,
      expires_at = case when p_decision in ('approve', 'publish') then now() + interval '30 days' else l.expires_at end
  where l.id = p_id and l.source_kind = 'tenant' and case
    when p_decision in ('approve', 'reject') then l.state = 'pending_review'
    when p_decision = 'unpublish' then l.state = 'published'
    when p_decision = 'publish' then l.state in ('unpublished', 'rejected', 'taken')
  end;

  if not found then
    raise exception using errcode = 'PT409', message = 'This action is unavailable for the room post''s current state.';
  end if;
end
$$;

create or replace function public.curator_review_buddy_post(p_id uuid, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode = '42501', message = 'Curator access required';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'publish', 'unpublish') then
    raise exception using errcode = '22023', message = 'Invalid review decision';
  end if;

  update private.search_buddies b
  set state = case p_decision
        when 'reject' then 'rejected'
        when 'unpublish' then 'closed'
        else 'active'
      end,
      expires_at = case when p_decision in ('approve', 'publish') then now() + interval '21 days' else b.expires_at end
  where b.id = p_id and b.owner_id is not null and not b.is_demo and case
    when p_decision in ('approve', 'reject') then b.state = 'pending_review'
    when p_decision = 'unpublish' then b.state = 'active'
    when p_decision = 'publish' then b.state in ('closed', 'rejected')
  end;

  if not found then
    raise exception using errcode = 'PT409', message = 'This action is unavailable for the buddy post''s current state.';
  end if;
end
$$;

revoke all on function public.curator_review_room_post(uuid, text), public.curator_review_buddy_post(uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.curator_review_room_post(uuid, text), public.curator_review_buddy_post(uuid, text)
  to authenticated;
