create table private.imports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  create_key uuid not null,
  input_kind text not null check (input_kind in ('paste','screenshot','board')),
  text text not null default '' check (length(text) <= 12000),
  review jsonb not null default '{}' check (jsonb_typeof(review) = 'object'),
  revision integer not null default 0 check (revision >= 0),
  status text not null default 'draft',
  attachment_key text,
  saved_lead_id uuid references private.hunt_items on delete set null,
  updated_at timestamptz not null default now(),
  unique(owner_id,create_key)
);

-- The manifest deliberately outlives the draft/user row to preserve cleanup tombstones.
create table private.import_attachments (
  key text primary key,
  owner_id uuid not null,
  draft_id uuid not null,
  mime text not null check (mime in ('image/jpeg','image/webp')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  deleted_at timestamptz
);
create index import_attachment_expiry_idx on private.import_attachments (expires_at);

create table private.import_attempts (
  draft_id uuid not null references private.imports on delete cascade,
  idempotency_key uuid not null,
  revision integer not null,
  state text not null,
  lease_token uuid not null,
  lease_until timestamptz not null,
  quota_day date,
  result jsonb,
  provider_usage jsonb,
  primary key (draft_id,idempotency_key)
);
create unique index import_one_active_attempt_idx on private.import_attempts(draft_id)
  where state in ('reserved','dispatching');
create table private.usage_daily (
  scope text not null,
  subject uuid not null,
  day date not null,
  used integer not null default 0 check (used >= 0),
  primary key (scope,subject,day)
);
create table private.ai_settings (
  singleton boolean primary key default true check (singleton),
  user_limit integer not null default 10 check (user_limit > 0),
  project_limit integer not null default 100 check (project_limit > 0)
);
insert into private.ai_settings default values;

create role gjh_import_writer nologin;
grant gjh_import_writer to postgres;
grant usage on schema private to gjh_import_writer;
grant create on schema private,public to gjh_import_writer;
grant execute on function private.hunt_actor(),public.save_hunt(jsonb) to gjh_import_writer;
grant select,insert,update on private.imports,private.import_attachments to gjh_import_writer;

alter table private.imports enable row level security;
alter table private.import_attachments enable row level security;
alter table private.import_attempts enable row level security;
alter table private.usage_daily enable row level security;
alter table private.ai_settings enable row level security;
create policy owner_imports on private.imports for all to gjh_import_writer
using (owner_id=(select private.hunt_actor())) with check (owner_id=(select private.hunt_actor()));
create policy owner_attachments on private.import_attachments for all to gjh_import_writer
using (owner_id=(select private.hunt_actor())) with check (owner_id=(select private.hunt_actor()));

create function private.import_json(p private.imports)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',p.id,'input_kind',p.input_kind,'text',p.text,'review',p.review,
    'revision',p.revision,'status',p.status,'attachment_key',p.attachment_key,'saved_lead_id',p.saved_lead_id)
$$;

create function public.save_import(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  item private.imports;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or length(p_data::text)>65000
    or (p_data - array['id','input_kind','create_key','text','review']) <> '{}'::jsonb
    or (p_data ? 'text' and jsonb_typeof(p_data->'text') is distinct from 'string')
    or (p_data ? 'review' and jsonb_typeof(p_data->'review') is distinct from 'object')
  then raise exception using errcode='22023',message='Invalid import draft'; end if;
  if p_data->>'id' is null then
    insert into private.imports(owner_id,create_key,input_kind,text,review)
    values (actor,(p_data->>'create_key')::uuid,p_data->>'input_kind',
      coalesce(p_data->>'text',''),coalesce(p_data->'review','{}'))
    on conflict(owner_id,create_key) do nothing returning * into item;
    if item.id is null then
      select * into strict item from private.imports
      where owner_id=actor and create_key=(p_data->>'create_key')::uuid;
    end if;
  else
    update private.imports set
      text=coalesce(p_data->>'text',text),
      review=coalesce(p_data->'review',review),
      revision=revision+1,
      status='draft',
      updated_at=now()
    where id=(p_data->>'id')::uuid and owner_id=actor and saved_lead_id is null
    returning * into item;
  end if;
  if item.id is null then return null; end if;
  return private.import_json(item);
end
$$;

create function public.get_import(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.import_json(i) from private.imports i where id=p_id and owner_id=private.hunt_actor()
$$;

create function public.list_imports()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id,'input_kind',input_kind,'status',status,
    'title',review->>'title') order by updated_at desc),'[]')
  from private.imports where owner_id=private.hunt_actor() and saved_lead_id is null
$$;

create function public.finish_import(p_draft uuid,p_review jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.hunt_actor();
  item private.imports;
  lead uuid;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if jsonb_typeof(p_review) is distinct from 'object' or length(p_review::text)>48000
    or (p_review - array['title','category','city','point','notes','visit_date','status','rent_basis','charges']) <> '{}'::jsonb
  then raise exception using errcode='22023',message='Invalid reviewed lead'; end if;
  select * into item from private.imports where id=p_draft and owner_id=actor for update;
  if not found then return null; end if;
  if item.saved_lead_id is not null then return jsonb_build_object('id',item.saved_lead_id); end if;
  lead := (public.save_hunt(p_review || jsonb_build_object('create_key',p_draft))->>'id')::uuid;
  update private.imports set review=review || p_review,revision=revision+1,status='saved',saved_lead_id=lead,updated_at=now()
  where id=p_draft and owner_id=actor;
  return jsonb_build_object('id',lead);
end
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('hunt-source-private','hunt-source-private',false,400000,array['image/webp','image/jpeg'])
on conflict (id) do update set public=false,file_size_limit=400000,allowed_mime_types=array['image/webp','image/jpeg'];

create function public.reserve_attachment(p_draft uuid,p_mime text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item private.imports;
  actor uuid := private.hunt_actor();
  canonical text;
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  if coalesce(p_mime,'') not in ('image/webp','image/jpeg') then
    raise exception using errcode='22023',message='Unsupported source format';
  end if;
  select * into item from private.imports where id=p_draft and owner_id=actor
    and input_kind <> 'paste' and saved_lead_id is null for update;
  if not found then return null; end if;
  if item.attachment_key is not null then
    update private.import_attachments set deleted_at=coalesce(deleted_at,now()) where key=item.attachment_key and owner_id=actor;
  end if;
  canonical := actor::text||'/'||p_draft::text||'/'||gen_random_uuid()::text
    ||case when p_mime='image/jpeg' then '.jpg' else '.webp' end;
  insert into private.import_attachments(key,owner_id,draft_id,mime) values(canonical,actor,p_draft,p_mime);
  update private.imports set attachment_key=canonical,revision=revision+1,status='draft',updated_at=now() where id=p_draft;
  return jsonb_build_object('bucket','hunt-source-private','key',canonical,'mime',p_mime);
end
$$;

create function public.authorize_attachment(p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('bucket','hunt-source-private','key',a.key,'mime',a.mime,'draft_id',a.draft_id)
  from private.import_attachments a join private.imports i on i.id=a.draft_id and i.attachment_key=a.key
  where a.key=p_key and a.owner_id=private.hunt_actor() and i.owner_id=a.owner_id
    and a.deleted_at is null and a.expires_at>now()
$$;

create function public.delete_attachment(p_key text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := private.hunt_actor();
begin
  if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
  update private.imports set attachment_key=null,revision=revision+1,updated_at=now()
    where owner_id=actor and attachment_key=p_key;
  update private.import_attachments set deleted_at=coalesce(deleted_at,now()) where owner_id=actor and key=p_key;
  return found;
end
$$;

-- The only browser storage permission is INSERT on a live reservation.
create policy import_attachment_insert on storage.objects for insert to authenticated
with check (
  bucket_id='hunt-source-private' and public.authorize_attachment(name) is not null
);

alter function private.import_json(private.imports) owner to gjh_import_writer;
alter function public.save_import(jsonb) owner to gjh_import_writer;
alter function public.get_import(uuid) owner to gjh_import_writer;
alter function public.list_imports() owner to gjh_import_writer;
alter function public.finish_import(uuid,jsonb) owner to gjh_import_writer;
alter function public.reserve_attachment(uuid,text) owner to gjh_import_writer;
alter function public.authorize_attachment(text) owner to gjh_import_writer;
alter function public.delete_attachment(text) owner to gjh_import_writer;
revoke create on schema private,public from gjh_import_writer;
revoke all on function private.import_json(private.imports) from public,anon,authenticated,service_role;
revoke all on function public.save_import(jsonb),public.get_import(uuid),public.list_imports(),public.finish_import(uuid,jsonb),
 public.reserve_attachment(uuid,text),public.authorize_attachment(text),public.delete_attachment(text)
 from public,anon,authenticated,service_role;
grant execute on function public.save_import(jsonb),public.get_import(uuid),public.list_imports(),public.finish_import(uuid,jsonb),
 public.reserve_attachment(uuid,text),public.authorize_attachment(text),public.delete_attachment(text) to authenticated;
