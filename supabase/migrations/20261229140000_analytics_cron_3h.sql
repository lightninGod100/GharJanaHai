do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.alter_job(job.jobid, schedule => cadence.schedule)
    from cron.job as job
    join (values
      ('gharjanahai-refresh-channel-roi', '6 */3 * * *'),
      ('gharjanahai-refresh-analytics', '7 */3 * * *')
    ) as cadence(jobname, schedule) on cadence.jobname = job.jobname
    where job.schedule is distinct from cadence.schedule;
  end if;
end
$$;
