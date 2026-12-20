create or replace function public.record_listing_review_observations(p_observations jsonb)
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
    and length(observation.source_url) <= 560 and observation.source_url ~* '^https://(www\.)?magicbricks\.com/propertyDetails/[^[:space:]]+$'
    and length(observation.final_url) <= 600 and observation.final_url ~* '^https://(www\.)?magicbricks\.com/[^[:space:]]*$'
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
