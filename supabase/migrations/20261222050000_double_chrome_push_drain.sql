-- Increase Chrome capture inbox drain frequency from every 5 minutes to every 2 minutes (15 posts/run).
select cron.schedule('chrome_push_drain', '*/2 * * * *', 'select private.trigger_chrome_push_drain()');
