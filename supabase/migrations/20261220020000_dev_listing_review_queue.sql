create table private.listing_reviews (
  listing_id uuid primary key references private.listings on delete cascade,
  source_url text not null,
  final_url text not null,
  reason text not null check (reason in ('different_destination', 'sale_candidate', 'removed_candidate', 'rental_detail_seen')),
  checked_at timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  kept_at timestamptz,
  kept_by uuid references auth.users on delete set null
);

alter table private.listing_reviews enable row level security;
revoke all on private.listing_reviews from public, anon, authenticated, service_role;

create function public.record_listing_review_observations(p_observations jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare saved integer;
begin
  if jsonb_typeof(p_observations) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Expected listing observations';
  end if;
  if jsonb_array_length(p_observations) > 100 then
    raise exception using errcode = '22023', message = 'Observation batch is too large';
  end if;

  insert into private.listing_reviews as current_review (listing_id, source_url, final_url, reason)
  select observation.listing_id, observation.source_url, observation.final_url, observation.reason
  from jsonb_to_recordset(p_observations) as observation(listing_id uuid, source_url text, final_url text, reason text)
  join private.listings listing on listing.id = observation.listing_id
  where listing.state = 'published' and not listing.is_demo and listing.expires_at > now()
    and observation.source_url ~* '^https://(www\.)?magicbricks\.com/propertyDetails/[^[:space:]]{1,510}$'
    and observation.final_url ~* '^https://(www\.)?magicbricks\.com/[^[:space:]]{0,560}$'
    and exists (select 1 from private.contact_paths contact where contact.listing_id = listing.id
      and contact.kind = 'source_url' and contact.source_url = observation.source_url
      and contact.revoked_at is null and contact.verified_at is not null)
  on conflict (listing_id) do update
    set source_url = excluded.source_url, final_url = excluded.final_url, reason = excluded.reason,
        checked_at = excluded.checked_at,
        revision = case when (current_review.source_url, current_review.final_url, current_review.reason)
          is distinct from (excluded.source_url, excluded.final_url, excluded.reason)
          then excluded.revision else current_review.revision end,
        kept_at = case when (current_review.source_url, current_review.final_url, current_review.reason)
          is not distinct from (excluded.source_url, excluded.final_url, excluded.reason) then current_review.kept_at end,
        kept_by = case when (current_review.source_url, current_review.final_url, current_review.reason)
          is not distinct from (excluded.source_url, excluded.final_url, excluded.reason) then current_review.kept_by end;
  get diagnostics saved = row_count;
  return saved;
end
$$;

create function public.dev_listing_review_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_dev_user() then raise exception using errcode = '42501', message = 'Dev access required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'listing_id', review.listing_id, 'title', listing.title, 'reason', review.reason,
    'source_url', review.source_url, 'final_url', review.final_url, 'checked_at', review.checked_at,
    'revision', review.revision
  ) order by review.checked_at desc, review.listing_id), '[]'::jsonb) into result
  from private.listing_reviews review join private.listings listing on listing.id = review.listing_id
  where review.reason <> 'rental_detail_seen' and review.kept_at is null
    and listing.state = 'published' and not listing.is_demo and listing.expires_at > now()
    and exists (select 1 from private.contact_paths contact where contact.listing_id = listing.id
      and contact.kind = 'source_url' and contact.source_url = review.source_url
      and contact.revoked_at is null and contact.verified_at is not null);
  return result;
end
$$;

create function public.dev_keep_listing_review(p_listing_id uuid, p_revision uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then raise exception using errcode = '42501', message = 'Dev access required'; end if;
  update private.listing_reviews set kept_at = now(), kept_by = auth.uid()
  where listing_id = p_listing_id and revision = p_revision and kept_at is null and reason <> 'rental_detail_seen';
  return found;
end
$$;

revoke all on function public.record_listing_review_observations(jsonb), public.dev_listing_review_queue(),
  public.dev_keep_listing_review(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_listing_review_observations(jsonb) to service_role;
grant execute on function public.dev_listing_review_queue(), public.dev_keep_listing_review(uuid, uuid) to authenticated;
