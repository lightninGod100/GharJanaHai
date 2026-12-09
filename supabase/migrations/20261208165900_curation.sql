create table private.curator_roles (
  user_id uuid primary key references auth.users on delete cascade
);
create table private.share_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users on delete cascade,
  create_key uuid not null,
  lead_id uuid references private.hunt_items on delete set null,
  draft_id uuid references private.imports on delete set null,
  input_kind text not null,
  preview jsonb not null,
  flags text[] not null default '{}',
  reviewer_contact text,
  assigned_to uuid references auth.users on delete set null,
  state text not null check(state in ('private','pending','needs_changes','approved','revoked')),
  listing_id uuid references private.listings on delete set null,
  reviewed_by uuid references auth.users on delete set null,
  reviewed_at timestamptz,
  reason text,
  created_at timestamptz not null default now(),
  unique(owner_id,create_key)
);
create unique index one_pending_lead_share on private.share_requests(lead_id)
  where state='pending' and lead_id is not null;
create table private.listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references private.listings on delete cascade,
  reporter_id uuid references auth.users on delete set null,
  kind text not null check(kind in ('claim','taken','remove')),
  reason text,
  state text not null default 'pending' check(state in ('pending','dismiss','taken','remove')),
  resolved_by uuid references auth.users on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

alter table private.contact_paths add column poster_channel text check(poster_channel in ('whatsapp','telegram','linkedin','instagram'));
alter table private.contact_paths add column permission_evidence text;
alter table private.contact_paths add column verified_by uuid references auth.users on delete set null;
alter table private.curator_roles enable row level security;
alter table private.share_requests enable row level security;
alter table private.listing_reports enable row level security;
revoke all on private.curator_roles,private.share_requests,private.listing_reports from public,anon,authenticated,service_role;

create function private.is_curator(p_actor uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from private.curator_roles where user_id=p_actor)
$$;

create function public.curation_role()
returns boolean language sql stable security definer set search_path='' as $$
  select private.is_curator(private.hunt_actor())
$$;

-- Only specific posts on supported communities, never a group homepage or invitation.
create function private.usable_post_url(p_url text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_url~*'^https://((www\.)?facebook\.com/groups/[a-z0-9._-]+/posts/[0-9]+|(www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?|t\.me/[a-z0-9_]+/[0-9]+)/?$',false)
$$;

create function private.validate_share_preview(p_preview jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 p extensions.geometry;
begin
 if jsonb_typeof(p_preview) is distinct from 'object' or length(p_preview::text)>30000
  or (p_preview-array['title','locality_id','category','rent_basis','point','precision','charges',
    'property_id','source_url','posted_on','broker_hint','society'])<>'{}'::jsonb
  or length(coalesce(btrim(p_preview->>'title'),'')) not between 1 and 180
  or coalesce(p_preview->>'category','') not in ('room','flat','pg')
  or (p_preview->>'rent_basis' is not null and p_preview->>'rent_basis' not in ('room','flat','bed'))
  or coalesce(p_preview->>'precision','approx_area') not in ('approx_area','exact_society')
  or length(coalesce(p_preview->>'source_url',''))>512
  or length(coalesce(p_preview->>'society',''))>180
 then raise exception using errcode='22023',message='Invalid public field preview'; end if;
 if not exists(select 1 from private.localities l join private.cities c on c.id=l.city_id
   where l.id=(p_preview->>'locality_id')::uuid and c.slug='pune' and c.public_enabled)
 then raise exception using errcode='22023',message='Choose a Pune locality'; end if;
 p:=private.hunt_point(p_preview->'point');
 if p is null or extensions.st_x(p) not between 73.59 and 74.16 or extensions.st_y(p) not between 18.35 and 18.76
 then raise exception using errcode='22023',message='Confirm a Pune point before requesting publication'; end if;
 if p_preview->>'property_id' is not null and (p_preview->>'category'<>'pg' or not exists(
   select 1 from private.properties where id=(p_preview->>'property_id')::uuid and is_public and category='pg'
   and locality_id=(p_preview->>'locality_id')::uuid
 )) then raise exception using errcode='22023',message='PG place does not match the reviewed vacancy'; end if;
 perform private.hunt_charges(coalesce(p_preview->'charges','[]'));
 return p_preview;
end
$$;

create function public.submit_share(p_key uuid,p_lead uuid,p_preview jsonb,p_consent boolean,p_reviewer_contact text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 item private.share_requests;
 safe jsonb;
 source_contact text:=nullif(btrim(p_reviewer_contact),'');
 state text;
 input_name text;
begin
 if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
 if not coalesce(p_consent,false) or p_key is null then raise exception using errcode='22023',message='Explicit consent is required'; end if;
 if length(coalesce(source_contact,''))>180 then raise exception using errcode='22023',message='Invalid reviewer-only contact'; end if;
 perform 1 from private.hunt_items where id=p_lead and owner_id=actor for update;
 if not found then raise exception using errcode='PT404',message='Owned lead unavailable'; end if;
 select * into item from private.share_requests where owner_id=actor and create_key=p_key;
 if not found then
   select * into item from private.share_requests where lead_id=p_lead and owner_id=actor and share_requests.state='pending';
 end if;
 if item.id is not null then return jsonb_build_object('id',item.id,'state',item.state); end if;
 safe:=private.validate_share_preview(p_preview);
 state:=case when private.usable_post_url(safe->>'source_url') or source_contact is not null then 'pending' else 'private' end;
 select input_kind into input_name from private.imports where owner_id=actor and saved_lead_id=p_lead limit 1;
 insert into private.share_requests(owner_id,create_key,lead_id,input_kind,preview,state,reviewer_contact,assigned_to,flags)
 values(actor,p_key,p_lead,coalesce(input_name,'manual'),safe,state,source_contact,
   case when source_contact is not null then (select user_id from private.curator_roles order by user_id limit 1) end,
   case when safe->>'broker_hint'='true' then array['broker'] else array[]::text[] end)
 returning * into item;
 return jsonb_build_object('id',item.id,'state',item.state);
end
$$;

create function public.submit_intake(p_key uuid,p_draft uuid,p_preview jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 source private.imports;
 item private.share_requests;
 safe jsonb;
 flags text[]:='{}';
begin
 if not private.is_curator(actor) then raise exception using errcode='42501',message='Curator access required'; end if;
 if p_key is null then raise exception using errcode='22023',message='Intake key required'; end if;
 select * into source from private.imports where id=p_draft and owner_id=actor for update;
 if not found then raise exception using errcode='PT404',message='Owned intake source unavailable'; end if;
 select * into item from private.share_requests where owner_id=actor and create_key=p_key;
 if found then return jsonb_build_object('id',item.id,'state',item.state); end if;
 safe:=private.validate_share_preview(p_preview);
 if source.text~*'broker|brokerage|agent fee' or safe->>'broker_hint'='true' then flags:=array_append(flags,'broker');end if;
 if source.text~*'advance fee|upfront fee|before.*viewing|verification fee' then flags:=array_append(flags,'scam');end if;
 if safe->>'posted_on' is null then flags:=array_append(flags,'date_unconfirmed');end if;
 insert into private.share_requests(owner_id,create_key,draft_id,input_kind,preview,state,flags)
 values(actor,p_key,p_draft,source.input_kind,safe,'pending',flags) returning * into item;
 return jsonb_build_object('id',item.id,'state',item.state);
end
$$;

create function public.share_status(p_lead uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'state',state,'reason',reason,'listing_id',listing_id)
 from private.share_requests where lead_id=p_lead and owner_id=private.hunt_actor()
 order by (state='pending') desc,created_at desc limit 1
$$;

create function public.claim_curation(p_request uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor();
begin
 if not private.is_curator(actor) then raise exception using errcode='42501',message='Curator access required'; end if;
 update private.share_requests set assigned_to=actor where id=p_request and state='pending' and assigned_to is null;
 return found;
end
$$;

create function public.list_curation()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor();
begin
 if not private.is_curator(actor) then raise exception using errcode='42501',message='Curator access required'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'preview',s.preview,'state',s.state,
   'input_kind',s.input_kind,'flags',s.flags,'reviewer_contact',case when s.assigned_to=actor then s.reviewer_contact end,
   'claimable',s.state='pending' and s.reviewer_contact is not null and s.assigned_to is null,'listing_id',s.listing_id,
   'duplicates',(select coalesce(jsonb_agg(jsonb_build_object('id',candidate.id,'title',candidate.title)),'[]')
     from (select distinct v.id,v.title from private.visible_vacancies v
       where ((v.locality_id=(s.preview->>'locality_id')::uuid and v.category::text=s.preview->>'category' and
         (lower(v.title)=lower(s.preview->>'title') or v.rent_inr in (
           select (x->>'amount_inr')::integer from jsonb_array_elements(coalesce(s.preview->'charges','[]')) x
           where x->>'type'='rent'
         ))) or (s.preview->>'source_url' is not null and v.source_url=s.preview->>'source_url'))
       and v.id is distinct from s.listing_id limit 5) candidate)
   ) order by s.created_at desc),'[]')
 from (select * from private.share_requests where state in ('pending','needs_changes','approved')
   order by created_at desc limit 100) s);
end
$$;

create function private.hide_curated_listing(p_listing uuid,p_state text)
returns void language plpgsql set search_path='' as $$
begin
 update private.listings set state=p_state where id=p_listing;
 update private.contact_paths set revoked_at=coalesce(revoked_at,now()) where listing_id=p_listing;
 update private.share_requests set state='revoked' where listing_id=p_listing and state='approved';
end
$$;

create function public.review_share(p_request uuid,p_action text,p_evidence jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=private.hunt_actor();
 item private.share_requests;
 source_kind text;
 post_date date;
 confirm_date date;
 verified_url text;
 channel text;
 handle text;
 expiry timestamptz;
 listing uuid;
 today date:=private.kolkata_day(now());
begin
 if not private.is_curator(actor) then raise exception using errcode='42501',message='Curator access required'; end if;
 if p_action='revoke' then
   select listing_id into listing from private.share_requests where id=p_request;
   if listing is null then raise exception using errcode='PT404',message='Published review item unavailable'; end if;
   perform 1 from private.listings where id=listing for update;
 end if;
 select * into item from private.share_requests where id=p_request for update;
 if not found or item.state='private' then raise exception using errcode='PT404',message='Review item unavailable'; end if;

 if p_action='needs_changes' and item.state='pending' then
   update private.share_requests set state='needs_changes',reason=left(nullif(btrim(p_evidence->>'reason'),''),500),
     reviewed_at=now(),reviewed_by=actor where id=p_request;
   return jsonb_build_object('id',p_request,'state','needs_changes');
 end if;
 if p_action='revoke' and item.listing_id is not null then
   if item.listing_id is distinct from listing then
     raise exception using errcode='PT409',message='The published review item changed';
   end if;
   perform private.hide_curated_listing(item.listing_id,'unpublished');
   return jsonb_build_object('id',p_request,'state','revoked');
 end if;
 if p_action='approve' and item.state='approved' then
   return jsonb_build_object('id',p_request,'state','approved','listing_id',item.listing_id,
     'expires_at',(select expires_at from private.listings where id=item.listing_id));
 end if;
 if p_action is distinct from 'approve' or item.state<>'pending' or jsonb_typeof(p_evidence) is distinct from 'object'
 then raise exception using errcode='22023',message='Pending review and verification are required'; end if;

 source_kind:=p_evidence->>'kind';
 post_date:=(item.preview->>'posted_on')::date;
 confirm_date:=(p_evidence->>'confirmed_on')::date;
 if (post_date is null and confirm_date is null) or post_date>today or confirm_date>today
   or greatest(post_date,confirm_date)<today-13 then
   raise exception using errcode='22023',message='Supply a recent, dated availability confirmation';
 end if;
 expiry:=((greatest(post_date,confirm_date)+14)::timestamp at time zone 'Asia/Kolkata');
 if source_kind='source_url' then
   verified_url:=p_evidence->>'url';
   if not private.usable_post_url(verified_url) or p_evidence->'verified' is distinct from 'true'::jsonb
   then raise exception using errcode='22023',message='Verify a specific accessible source post with a contact route'; end if;
   perform pg_advisory_xact_lock(hashtextextended(lower(rtrim(verified_url,'/')),93412));
   if exists(select 1 from private.visible_vacancies v where lower(rtrim(v.source_url,'/'))=lower(rtrim(verified_url,'/'))) then
     raise exception using errcode='PT409',message='This source post already has an active vacancy';
   end if;
 elsif source_kind='poster_permission' then
   channel:=p_evidence->>'channel';
   handle:=btrim(p_evidence->>'handle');
   if coalesce(channel,'') not in ('whatsapp','telegram','linkedin','instagram') or coalesce(length(handle),0) not between 1 and 180
    or handle~'[[:cntrl:]]' or length(coalesce(btrim(p_evidence->>'permission'),'')) not between 8 and 500
   then raise exception using errcode='22023',message='Document explicit permission for the exact contact'; end if;
 else raise exception using errcode='22023',message='A verified contact path is required';
 end if;

 insert into private.listings(property_id,title,category,source_kind,locality_id,point,precision,rent_basis,
  is_broker,state,posted_at,last_confirmed_at,expires_at)
 values((item.preview->>'property_id')::uuid,item.preview->>'title',(item.preview->>'category')::private.catalog_category,
   case when item.lead_id is null then 'curated' else 'shared' end,(item.preview->>'locality_id')::uuid,
   private.hunt_point(item.preview->'point'),coalesce((item.preview->>'precision')::private.pin_precision,'approx_area'),
   (item.preview->>'rent_basis')::private.rent_basis,(item.preview->>'broker_hint')::boolean,'published',
   post_date::timestamp at time zone 'Asia/Kolkata',confirm_date::timestamp at time zone 'Asia/Kolkata',expiry)
 returning id into listing;

 insert into private.listing_charges(listing_id,type,state,amount_inr,due,multiplier_months,multiplier_basis,first_payment_at_signing)
 select listing,x.type::private.charge_type,x.state::private.charge_state,x.amount_inr,x.due::private.charge_due,
  x.multiplier_months,x.multiplier_basis::private.rent_basis,x.first_payment_at_signing
 from jsonb_to_recordset(coalesce(item.preview->'charges','[]')) x(type text,state text,amount_inr integer,due text,
  multiplier_months numeric,multiplier_basis text,first_payment_at_signing boolean);
 insert into private.contact_paths(listing_id,kind,source_url,source_access,poster_contact,poster_channel,
   permission_evidence,verified_by,verified_at)
 values(listing,source_kind::private.contact_kind,verified_url,case when verified_url is not null then left(p_evidence->>'access',120) end,
   handle,channel,case when handle is not null then btrim(p_evidence->>'permission') end,actor,now());

 update private.share_requests set state='approved',listing_id=listing,reviewed_by=actor,reviewed_at=now() where id=p_request;
 return jsonb_build_object('id',p_request,'state','approved','listing_id',listing,'expires_at',expiry);
end
$$;

create function public.curator_listing_action(p_listing uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); item private.listings; changed timestamptz:=now();
begin
 select * into item from private.listings where id=p_listing for update;
 if not found or (not private.is_curator(actor) and (actor is null or item.owner_id is distinct from actor)) then
   raise exception using errcode='PT404',message='Listing unavailable for management';
 end if;
 if p_action='withdraw' then
   perform private.hide_curated_listing(p_listing,'unpublished');
   item.state:='unpublished';
 elsif not exists(select 1 from private.visible_vacancies where id=p_listing) then
   raise exception using errcode='PT409',message='Only an active room may be renewed';
 elsif p_action='bump' then
   update private.listings set bumped_at=changed where id=p_listing returning * into item;
 elsif p_action='reconfirm' then
   update private.listings set last_confirmed_at=changed,expires_at=changed+interval '14 days'
     where id=p_listing returning * into item;
 else raise exception using errcode='22023',message='Unsupported listing action'; end if;
 return jsonb_build_object('id',item.id,'state',item.state,'bumped_at',item.bumped_at,
   'posted_at',item.posted_at,'last_confirmed_at',item.last_confirmed_at,'expires_at',item.expires_at);
end
$$;

create function public.report_listing(p_listing uuid,p_kind text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); report_id uuid;
begin
 if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
 if coalesce(p_kind,'') not in ('claim','taken','remove') or length(coalesce(p_reason,''))>500 then
   raise exception using errcode='22023',message='Invalid report';
 end if;
 if not exists(select 1 from private.visible_vacancies where id=p_listing) then
   raise exception using errcode='PT404',message='Listing unavailable for reporting';
 end if;
 insert into private.listing_reports(listing_id,reporter_id,kind,reason)
 values(p_listing,actor,p_kind,nullif(btrim(p_reason),'')) returning id into report_id;
 return jsonb_build_object('id',report_id,'state','pending');
end
$$;

create function public.resolve_report(p_report uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=private.hunt_actor(); item private.listing_reports; owner_id uuid;
begin
 if coalesce(p_action,'') not in ('dismiss','taken','remove') then
   raise exception using errcode='22023',message='Unsupported report resolution';
 end if;
 select * into item from private.listing_reports where id=p_report;
 select l.owner_id into owner_id from private.listings l where l.id=item.listing_id for update;
 if item.id is null or actor is null or (owner_id is distinct from actor and not private.is_curator(actor)) then
   raise exception using errcode='PT404',message='Report unavailable for resolution';
 end if;
 if item.kind='claim' and p_action<>'dismiss' then
   raise exception using errcode='22023',message='Claims require verification and cannot transfer ownership';
 end if;
 update private.listing_reports set state=p_action,resolved_by=actor,resolved_at=now()
   where id=p_report and state='pending' returning * into item;
 if not found then raise exception using errcode='PT409',message='Report already resolved'; end if;
 if p_action in ('taken','remove') then
   perform private.hide_curated_listing(item.listing_id,case when p_action='taken' then 'taken' else 'unpublished' end);
 end if;
 return jsonb_build_object('id',p_report,'state',p_action);
end
$$;

create function public.list_reports()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'listing_id',r.listing_id,'title',l.title,
  'kind',r.kind,'reason',r.reason) order by r.created_at desc),'[]')
 from private.listing_reports r join private.listings l on l.id=r.listing_id
 where r.state='pending' and (l.owner_id=private.hunt_actor() or private.is_curator(private.hunt_actor()))
$$;

create or replace function public.reveal_contact(p_listing uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 actor uuid:=private.hunt_actor();
 live private.listings;
 path_id uuid;
 path_kind private.contact_kind;
 channel text;
 contact_handle text;
begin
 if actor is null then raise exception using errcode='42501',message='Sign in required'; end if;
 select * into live from private.listings where id=p_listing for update;
 select v.contact_kind into path_kind from private.visible_vacancies v where v.id=p_listing;
 if path_kind='tenant_request' then
   if live.owner_id=actor or not exists(select 1 from private.connection_requests
     where listing_id=p_listing and seeker_id=actor and state='accepted') then
     raise exception using errcode='PT404',message='Contact is unavailable';
   end if;
   select p.id,m.channel,m.handle into path_id,channel,contact_handle
   from private.contact_paths p join private.contact_methods m on m.id=p.contact_method_id
   where p.listing_id=p_listing and p.kind='tenant_request' and p.revoked_at is null and p.verified_at<=now()
     and m.owner_id=live.owner_id and m.revoked_at is null
   order by p.verified_at desc,p.id limit 1 for update of p,m;
 elsif path_kind='poster_permission' and not live.is_demo then
   select p.id,p.poster_channel,p.poster_contact into path_id,channel,contact_handle
   from private.contact_paths p where p.listing_id=p_listing and p.kind='poster_permission'
     and p.revoked_at is null and p.verified_at<=now() and p.poster_channel is not null
     and length(p.permission_evidence)>0 and p.verified_by is not null
   order by p.verified_at desc,p.id limit 1 for update of p;
 end if;
 if path_id is null then raise exception using errcode='PT404',message='Contact is unavailable'; end if;
 perform private.claim_contact_reveal(actor,p_listing,path_id,now());
 return jsonb_build_object('channel',channel,'handle',contact_handle);
end
$$;

revoke all on function private.is_curator(uuid),private.usable_post_url(text),private.validate_share_preview(jsonb),
 private.hide_curated_listing(uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.curation_role(),public.submit_share(uuid,uuid,jsonb,boolean,text),public.submit_intake(uuid,uuid,jsonb),
 public.share_status(uuid),public.claim_curation(uuid),public.list_curation(),public.review_share(uuid,text,jsonb),public.curator_listing_action(uuid,text),
 public.report_listing(uuid,text,text),public.resolve_report(uuid,text),public.list_reports()
 from public,anon,authenticated,service_role;
grant execute on function public.curation_role(),public.submit_share(uuid,uuid,jsonb,boolean,text),public.submit_intake(uuid,uuid,jsonb),
 public.share_status(uuid),public.claim_curation(uuid),public.list_curation(),public.review_share(uuid,text,jsonb),public.curator_listing_action(uuid,text),
 public.report_listing(uuid,text,text),public.resolve_report(uuid,text),public.list_reports() to authenticated;
