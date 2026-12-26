-- Hash each distinct trigram to a parity bit. Collisions can decrease the measured
-- distance, so use the signature only to reject candidates before exact comparison.
create function private.ingest_trgm_sig(p_text text, out n integer, out sig bit(1024))
language sql immutable strict parallel safe set search_path = '' as $$
  with t as (
    select hashtext(trigram) & 1023 as b from unnest(extensions.show_trgm(p_text)) as trigrams(trigram)
  ), odd as (
    select b from t group by b having count(*) % 2 = 1
  )
  select (select count(*)::integer from t),
    (select string_agg(case when o.b is null then '0' else '1' end, '' order by g.i)::bit(1024)
     from generate_series(0, 1023) g(i) left join odd o on o.b = g.i)
$$;

revoke all on function private.ingest_trgm_sig(text) from public, anon, authenticated, service_role;
grant execute on function private.ingest_trgm_sig(text) to gjh_ingest_writer;

create table private.ingest_text_fingerprints (
  item_id uuid primary key references private.ingest_items(id) on delete cascade,
  seen_at timestamptz not null,
  trgm_n integer not null,
  sig bit(1024) not null
);
create index ingest_text_fingerprints_n on private.ingest_text_fingerprints (trgm_n);

alter table private.ingest_text_fingerprints enable row level security;
revoke all on table private.ingest_text_fingerprints from public, anon, authenticated, service_role;
grant select on table private.ingest_text_fingerprints to gjh_ingest_writer;
create policy ingest_writer on private.ingest_text_fingerprints for select to gjh_ingest_writer using (true);

create function private.sync_ingest_text_fingerprint()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.norm_text is null then
    delete from private.ingest_text_fingerprints where item_id = new.id;
  else
    insert into private.ingest_text_fingerprints (item_id, seen_at, trgm_n, sig)
    select new.id, new.seen_at, s.n, s.sig from private.ingest_trgm_sig(new.norm_text) s
    on conflict (item_id) do update
    set seen_at = excluded.seen_at, trgm_n = excluded.trgm_n, sig = excluded.sig;
  end if;
  return new;
end
$$;

revoke all on function private.sync_ingest_text_fingerprint() from public, anon, authenticated, service_role;
create trigger sync_ingest_text_fingerprint
after insert or update of norm_text, seen_at on private.ingest_items
for each row execute function private.sync_ingest_text_fingerprint();

-- Run this as the migration role until it returns zero, before applying the check RPC migration.
create function private.backfill_ingest_text_fingerprints(p_batch integer default 500)
returns integer language plpgsql set search_path = '' as $$
declare
  inserted integer;
begin
  if p_batch is null or p_batch < 1 then
    raise exception using errcode = '22023', message = 'Fingerprint backfill batch size must be positive';
  end if;

  -- Lock the source rows so a concurrent update or delete cannot leave a stale fingerprint.
  with batch as materialized (
    select i.id, i.seen_at, i.norm_text
    from private.ingest_items i
    where i.norm_text is not null
      and not exists (select 1 from private.ingest_text_fingerprints f where f.item_id = i.id)
    order by i.id
    limit p_batch
    for no key update of i
  )
  insert into private.ingest_text_fingerprints (item_id, seen_at, trgm_n, sig)
  select b.id, b.seen_at, s.n, s.sig
  from batch b cross join lateral private.ingest_trgm_sig(b.norm_text) s
  on conflict (item_id) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end
$$;

revoke all on function private.backfill_ingest_text_fingerprints(integer)
  from public, anon, authenticated, service_role;
