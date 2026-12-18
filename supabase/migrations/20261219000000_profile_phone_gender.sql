alter table private.user_profiles
  add column phone text constraint user_profiles_phone_length
    check (phone is null or length(btrim(phone)) between 7 and 20),
  add column gender text constraint user_profiles_gender_allowed
    check (gender is null or gender in ('woman', 'man', 'non_binary', 'prefer_not_to_say'));

drop function if exists public.update_my_profile(text, text);

create function public.update_my_profile(
  p_full_name text, p_default_city text, p_phone text default null, p_gender text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  display_name text := regexp_replace(coalesce(p_full_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  city text := regexp_replace(coalesce(p_default_city, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  clean_phone text := nullif(regexp_replace(p_phone, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  clean_gender text := nullif(regexp_replace(p_gender, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  profile private.user_profiles;
begin
  if actor is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;
  if length(display_name) > 100 or length(city) not between 1 and 60 then
    raise exception using errcode = '22023', message = 'Invalid display name or default city';
  end if;
  if length(clean_phone) not between 7 and 20
    or clean_gender not in ('woman', 'man', 'non_binary', 'prefer_not_to_say') then
    raise exception using errcode = '22023', message = 'Invalid phone number or gender';
  end if;
  perform private.ensure_account(actor);
  update private.user_profiles
    set full_name = nullif(display_name, ''), default_city = city, phone = clean_phone, gender = clean_gender
    where user_id = actor returning * into strict profile;
  return to_jsonb(profile) - 'user_id';
end
$$;

revoke all on function public.update_my_profile(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.update_my_profile(text, text, text, text) to authenticated;
