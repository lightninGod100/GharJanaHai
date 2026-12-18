create table private.support_tickets (
  id uuid primary key default gen_random_uuid(),
  reference text not null,
  created_at timestamptz not null default now(),
  topic text not null check (topic in ('removal', 'report', 'account', 'feedback')),
  email text not null check (length(trim(email)) between 5 and 254),
  listing_url text,
  requester_role text check (requester_role in ('owner', 'portal', 'renter', 'other')),
  message text not null check (length(trim(message)) between 5 and 2000),
  user_id uuid,
  status text not null default 'open' check (status in ('open', 'resolved', 'closed'))
);

alter table private.support_tickets enable row level security;
revoke all on private.support_tickets from public, anon, authenticated, service_role;

create function public.submit_support_ticket(
  p_topic text,
  p_email text,
  p_message text,
  p_listing_url text default null,
  p_requester_role text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text := trim(p_email);
  v_message text := trim(p_message);
  v_listing_url text := nullif(trim(p_listing_url), '');
  v_id uuid := gen_random_uuid();
  v_ref text := 'SUP-' || upper(substr(replace(v_id::text, '-', ''), 1, 6));
begin
  if coalesce(p_topic, '') not in ('removal', 'report', 'account', 'feedback')
    or length(coalesce(v_email, '')) not between 5 and 254
    or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    or length(coalesce(v_message, '')) not between 5 and 2000
    or length(v_listing_url) > 500
    or (p_requester_role is not null and p_requester_role not in ('owner', 'portal', 'renter', 'other'))
  then
    raise exception using errcode = '22023', message = 'Invalid support ticket';
  end if;

  insert into private.support_tickets (id, reference, topic, email, listing_url, requester_role, message, user_id)
  values (v_id, v_ref, p_topic, v_email, v_listing_url, p_requester_role, v_message, auth.uid());

  return jsonb_build_object('ok', true, 'id', v_id, 'reference', v_ref);
end
$$;

revoke all on function public.submit_support_ticket(text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.submit_support_ticket(text, text, text, text, text) to anon, authenticated;
