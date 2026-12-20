create or replace function public.list_curation()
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
   ) order by (s.state='approved'),s.created_at desc),'[]')
 from (select * from private.share_requests where state in ('pending','needs_changes','approved')
   and (state<>'approved' or ingest_item_id is null or reviewed_by is not null)
   order by (state='approved'),created_at desc limit 100) s);
end
$$;
