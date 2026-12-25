import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { devRef } from '../import/fixtures'

it('denies private RentMeUp archive reads and RPCs to anon, authenticated, and curator sessions', () => {
  // The CLI read-only role cannot switch roles. The SQL opens a read-only transaction as Postgres.
  const result = spawnSync(process.execPath, [
    resolve('node_modules/supabase/dist/supabase.js'), 'db', 'query', '--remote=' + devRef, '--yes',
    `begin read only;
    do $archive_test$
    declare
      archive_table regclass := 'private.rentmeup_archive'::regclass;
      lookup_rpc regprocedure := 'private.rentmeup_archive_known_ids(text[])'::regprocedure;
      upsert_rpc regprocedure := 'private.rentmeup_archive_upsert(jsonb)'::regprocedure;
      curator uuid := (select user_id from private.curator_roles order by user_id limit 1);
      session_role text;
      actor uuid;
    begin
      if curator is null then
        raise exception 'Missing curator fixture';
      end if;
      if not has_function_privilege('service_role', lookup_rpc, 'EXECUTE')
        or not has_function_privilege('service_role', upsert_rpc, 'EXECUTE')
        or has_table_privilege('service_role', archive_table, 'SELECT, INSERT, UPDATE, DELETE') then
        raise exception 'Invalid service role archive grants';
      end if;
      if exists (
        select 1 from pg_views
        where schemaname = 'public' and definition ilike '%rentmeup_archive%'
      ) or exists (
        select 1 from pg_matviews
        where schemaname = 'public' and definition ilike '%rentmeup_archive%'
      ) or exists (
        select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          -- A service-only ingest RPC can reference the archive.
          and (has_function_privilege('anon', p.oid, 'EXECUTE')
            or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
          and case when p.prokind in ('f', 'p') then pg_get_functiondef(p.oid) ilike '%rentmeup_archive%' else false end
      ) then
        raise exception 'User-accessible public-schema object references the archive';
      end if;

      for session_role, actor in
        select 'anon', null::uuid
        union all select 'authenticated', '00000000-0000-4000-8000-000000000001'::uuid
        union all select 'authenticated', curator
      loop
        if has_table_privilege(session_role, archive_table, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_any_column_privilege(session_role, archive_table, 'SELECT, INSERT, UPDATE, REFERENCES') then
          raise exception '% has archive privileges', session_role;
        end if;
        if has_function_privilege(session_role, lookup_rpc, 'EXECUTE')
          or has_function_privilege(session_role, upsert_rpc, 'EXECUTE') then
          raise exception '% has archive RPC privileges', session_role;
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', session_role)::text, true);
        execute format('set local role %I', session_role);
        if actor = curator and not public.is_dev_user() then
          raise exception 'Curator fixture did not receive dev access';
        end if;
        begin
          perform 1 from private.rentmeup_archive limit 1;
          raise exception '% could select the archive', session_role;
        exception when insufficient_privilege then
          null;
        end;
        begin
          perform private.rentmeup_archive_known_ids(array[]::text[]);
          raise exception '% could execute the archive lookup', session_role;
        exception when insufficient_privilege then
          null;
        end;
        begin
          perform private.rentmeup_archive_upsert('[]'::jsonb);
          raise exception '% could execute the archive upsert', session_role;
        exception when insufficient_privilege then
          null;
        end;
        reset role;
      end loop;
    end;
    $archive_test$;
    rollback;`,
  ], { encoding: 'utf8', timeout: 25_000 })
  expect(result.status, result.error?.message ?? result.stdout + result.stderr).toBe(0)
}, 30_000)
