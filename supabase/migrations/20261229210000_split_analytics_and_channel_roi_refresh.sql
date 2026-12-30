-- Give each on-demand rollup its own request and timeout.
create or replace function public.dev_refresh_analytics()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  perform pg_advisory_xact_lock(hashtext('private.refresh_analytics'));
  perform pg_advisory_xact_lock(hashtextextended('gharjanahai-refresh-analytics', 0));
  perform private.refresh_analytics();
  return public.dev_analytics();
end
$$;

alter function public.dev_refresh_analytics() owner to postgres;
revoke all on function public.dev_refresh_analytics() from public, anon, authenticated, service_role;
grant execute on function public.dev_refresh_analytics() to authenticated;

create or replace function public.dev_refresh_channel_roi()
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not public.is_dev_user() then
    raise exception using errcode = '42501', message = 'Dev access required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gharjanahai-refresh-channel-roi', 0));
  perform private.refresh_channel_roi();
  return public.dev_channel_roi();
end
$$;

alter function public.dev_refresh_channel_roi() owner to postgres;
revoke all on function public.dev_refresh_channel_roi() from public, anon, authenticated, service_role;
grant execute on function public.dev_refresh_channel_roi() to authenticated;

notify pgrst, 'reload schema';
