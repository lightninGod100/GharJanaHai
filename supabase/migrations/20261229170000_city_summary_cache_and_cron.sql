create table if not exists private.city_summary_cache (
  singleton boolean primary key default true check (singleton),
  payload jsonb not null
);
revoke all on private.city_summary_cache from public, anon, authenticated, service_role;

create or replace function private.compute_city_summary()
returns jsonb language sql stable set search_path = '' as $$
  with counts as (
    select l.city_id, count(*) as live_count
    from private.catalog_entries e join private.localities l on l.id = e.locality_id
    group by l.city_id
  )
  select jsonb_agg(jsonb_build_object('slug', home.slug, 'name', coalesce(c.name, home.name),
    'public_enabled', coalesce(c.public_enabled, false), 'live_count', coalesce(counts.live_count, 0)) order by home.position)
  from (values (1, 'pune', 'Pune'), (2, 'bengaluru', 'Bengaluru'), (3, 'mumbai', 'Mumbai'),
    (4, 'hyderabad', 'Hyderabad'), (5, 'delhi-ncr', 'Delhi NCR'), (6, 'chennai', 'Chennai')) home(position, slug, name)
  left join private.cities c on c.slug = replace(home.slug, '-', '_')
  left join counts on counts.city_id = c.id
$$;
revoke all on function private.compute_city_summary() from public, anon, authenticated, service_role;

-- Always refresh as a public viewer, including when invoked in a session with dev claims.
create or replace function private.refresh_city_summary_cache()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  insert into private.city_summary_cache as stored (singleton, payload)
  values (true, private.compute_city_summary())
  on conflict (singleton) do update set payload = excluded.payload
  where stored.payload is distinct from excluded.payload;
end
$$;
alter function private.refresh_city_summary_cache() owner to postgres;
revoke all on function private.refresh_city_summary_cache() from public, anon, authenticated, service_role;

create or replace function public.city_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  cached jsonb;
begin
  if not public.is_dev_user() then
    select payload into cached from private.city_summary_cache where singleton;
    if found then return cached; end if;
  end if;
  return private.compute_city_summary();
end
$$;
alter function public.city_summary() owner to postgres;
revoke all on function public.city_summary() from public, anon, authenticated, service_role;
grant execute on function public.city_summary() to anon, authenticated;

select private.refresh_city_summary_cache();

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;

  perform cron.unschedule(jobid)
  from cron.job where jobname in ('gharjanahai-refresh-analytics', 'gharjanahai-refresh-channel-roi');

  perform cron.alter_job(job.jobid, schedule => cadence.schedule)
  from cron.job as job
  join (values
    ('chrome_push_drain', '*/5 * * * *'),
    ('gharjanahai-expire-fb-link-holds', '17 * * * *'),
    ('gharjanahai-ingest-poll', '1-59/10 * * * *'),
    ('gharjanahai-enrich-photos', '4-59/10 * * * *'),
    ('gharjanahai-cleanup-imports', '8 2 * * *'),
    ('gharjanahai-live-listing-quality', '2-58/2 5 * * *'),
    ('gharjanahai-rentmeup-bangalore-archive', '6 */6 * * *')
  ) as cadence(jobname, schedule) on cadence.jobname = job.jobname
  where job.schedule is distinct from cadence.schedule;

  perform cron.schedule('gharjanahai-purge-expired-ingest', '23 * * * *',
    'select public.ingest_purge_expired()');
  perform cron.schedule('gharjanahai-cron-history-retention', '35 21 * * *',
    'delete from cron.job_run_details where start_time < now() - interval ''7 days''');
  perform cron.schedule('gharjanahai-refresh-city-summary', '2-59/5 * * * *',
    'select private.refresh_city_summary_cache()');
end
$$;
