do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;

  perform cron.alter_job(jobid, schedule => '* * * * *')
  from cron.job
  where jobname = 'chrome_push_drain'
    and schedule is distinct from '* * * * *';
end
$$;
