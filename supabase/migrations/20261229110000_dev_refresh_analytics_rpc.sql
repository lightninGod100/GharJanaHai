create function public.dev_refresh_analytics()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  perform pg_advisory_xact_lock(hashtext('private.refresh_analytics'));
  -- Wait for any hourly refresh so the rollup's try-lock can succeed here.
  perform pg_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0));
  perform private.refresh_analytics();
  return public.dev_analytics();
end
$$;

revoke all on function public.dev_refresh_analytics() from public, anon, authenticated, service_role;
grant execute on function public.dev_refresh_analytics() to authenticated;
