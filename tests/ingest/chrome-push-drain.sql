-- Run on a local database with the Chrome push migrations applied.
begin;
set local time zone 'America/Los_Angeles';

do $test$
declare
  budget_id uuid := gen_random_uuid();
  transient_id uuid := gen_random_uuid();
  item private.chrome_push_inbox;
  next_midnight timestamptz := (private.kolkata_day(now()) + 1)::timestamp at time zone 'Asia/Kolkata';
begin
  insert into private.chrome_push_inbox (id, source_handle, platform, external_id, raw_text, created_at, attempts)
  values
    (budget_id, 'drain-fixture', 'facebook', budget_id::text, 'Budget fixture', '-infinity', 2),
    (transient_id, 'drain-fixture', 'facebook', transient_id::text, 'Transient fixture', '-infinity', 0);

  perform 1 from public.claim_chrome_push_batch(2);
  if not public.finish_chrome_push_item(budget_id, 'deferred', null, 3) then
    raise exception 'Final available attempt was not deferred';
  end if;
  select * into strict item from private.chrome_push_inbox where id = budget_id;
  if item.state <> 'pending' or item.attempts <> 2 or item.claimed_at is not null
    or item.processed_at is not null or item.retry_after is distinct from next_midnight
    or item.last_error is distinct from 'Daily LLM limit reached; paused until midnight IST' then
    raise exception 'Invalid daily budget deferral: %', item;
  end if;

  if not public.finish_chrome_push_item(transient_id, 'pending', 'Transient error', 1) then
    raise exception 'Transient error was not returned to the queue';
  end if;
  select * into strict item from private.chrome_push_inbox where id = transient_id;
  if item.state <> 'pending' or item.attempts <> 1
    or item.retry_after is distinct from now() + interval '2 minutes' then
    raise exception 'Invalid transient backoff: %', item;
  end if;

  if exists (select 1 from public.claim_chrome_push_batch(25) where id in (budget_id, transient_id)) then
    raise exception 'Claim ignored retry_after';
  end if;

  update private.chrome_push_inbox set retry_after = now() where id in (budget_id, transient_id);
  select * into strict item from public.claim_chrome_push_batch(2) where id = budget_id;
  if item.attempts <> 3 or item.retry_after is not null then
    raise exception 'Resumed item did not receive its next attempt: %', item;
  end if;
  if public.finish_chrome_push_item(budget_id, 'done', null, 3, item.claimed_at - interval '1 second') then
    raise exception 'Stale lease finished a newer claim with the same attempt count';
  end if;
  if not public.finish_chrome_push_item(budget_id, 'pending', 'Transient error', 3, item.claimed_at) then
    raise exception 'Current lease could not finish its final attempt';
  end if;
  select * into strict item from private.chrome_push_inbox where id = budget_id;
  if item.state <> 'failed' or item.attempts <> 3 or item.retry_after is not null then
    raise exception 'Final transient attempt did not fail cleanly: %', item;
  end if;

  if not public.finish_chrome_push_item(transient_id, 'released', null, 2) then
    raise exception 'Unstarted claim was not released';
  end if;
  select * into strict item from private.chrome_push_inbox where id = transient_id;
  if item.state <> 'pending' or item.attempts <> 1 or item.retry_after is not null or item.claimed_at is not null then
    raise exception 'Unstarted claim did not become immediately eligible: %', item;
  end if;
end
$test$;

rollback;
