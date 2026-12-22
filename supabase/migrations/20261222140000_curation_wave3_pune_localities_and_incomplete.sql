-- Representative neighborhood points, longitude first. OSM object IDs identify map sources.
insert into private.localities as locality (city_id, name, aliases, representative_point)
select city.id, area.name, area.aliases, extensions.st_setsrid(extensions.st_makepoint(area.lng, area.lat), 4326)
from private.cities city
cross join (values
  ('Agarkar Nagar', array['Agarkarnagar', 'आगरकर नगर'], 73.87310, 18.52570), -- Housing.com locality map
  ('Bhugaon', array['Bhugav', 'Bhu Gaon', 'भूगाव'], 73.75011, 18.50001), -- OSM N6505735228
  ('Bhukum', array['Bhookum', 'भुकूम'], 73.72140, 18.49454), -- OSM N6505735230
  ('Bhumkar Chowk', array['Bhumkar Chauk', 'Bhumkar Bridge', 'भूमकर चौक'], 73.75268, 18.60596), -- GeoCords, Wakad junction
  ('Chikhali', array['Chikhli', 'चिखली'], 73.82668, 18.66424), -- CoordinatesFinder, Chikhali PCMC
  ('Dattawadi', array['Dattwadi', 'Dattavadi', 'Datta Wadi', 'दत्तवाडी'], 73.84301, 18.50070), -- OSM N245646391 (Pune City)
  ('Ghorpadi', array['Ghorpuri', 'Ghorpadi Gaon', 'घोरपडी'], 73.90010, 18.52685), -- OSM N674922373
  ('Gokhale Nagar', array['Gokhalenagar', 'Janwadi', 'Jan Wadi', 'गोखले नगर'], 73.82131, 18.52964), -- IndiaMapia, Gokhalenagar
  ('Hingne Khurd', array['Hingane Khurd', 'Hingne Anand Vihar', 'हिंगणे खुर्द'], 73.82510, 18.47967), -- OSM N2096194163
  ('Indrayani Nagar', array['Indrayani Nagar Bhosari', 'Indrayaninagar', 'इंद्रायणी नगर'], 73.83846, 18.63263), -- WorldPlaces and OSM W1533498389
  ('Kasba Peth', array['Kasba Peth Pune', 'Kasbapeth', 'कसबा पेठ'], 73.85827, 18.52191), -- OSM N245647083
  ('Khadki', array['Khadaki', 'Kirkee', 'खडकी'], 73.85078, 18.56818), -- OSM N531363969
  ('Kiwale', array['Kivale', 'किवळे'], 73.72765, 18.66067), -- Housing.com locality map, near OSM W1360551461
  ('Lokmanya Nagar', array['Lokmanyanagar', 'लोकमान्य नगर'], 73.84619, 18.50523), -- OSM N245646606
  ('Mangalwar Peth', array['Mangalvar Peth', 'Mangalwarpeth', 'मंगळवार पेठ'], 73.85921, 18.52434), -- OSM N2258420056
  ('Manjari Budruk', array['Manjari Bk', 'Manjri Budruk', 'Manjri Bk', 'मांजरी बुद्रुक'], 73.97741, 18.51849), -- OSM N8255415834
  ('Manjari Khurd', array['Manjri Khurd', 'Majari Khurd', 'मांजरी खुर्द'], 73.99204, 18.52580), -- OSM N4717857720
  ('Marunji', array['Marunjee', 'Marunji Gaon', 'मारुंजी'], 73.71565, 18.61167), -- OSM N9506688798
  ('Navi Peth', array['Navipeth', 'Navi Path', 'नवी पेठ'], 73.84415, 18.50927), -- OSM N245646635
  ('New Sangvi', array['Navi Sangvi', 'New Sangavi', 'New Sanghvi', 'Katepuram Chowk', 'नवी सांगवी'], 73.81469, 18.57912), -- Housing.com locality map
  ('Prabhat Road', array['Prabhat Rd', 'प्रभात रोड'], 73.83539, 18.51398), -- SquareYards, residential location on Prabhat Road
  ('Somwar Peth', array['Somvar Peth', 'Somwarpeth', 'सोमवार पेठ'], 73.86524, 18.52207), -- OSM N1232209872
  ('Thergaon', array['Ther Gaon', 'Thergaav', 'Dange Chowk', 'थेरगाव'], 73.77294, 18.60928), -- OSM N1223071281
  ('Tingre Nagar', array['Tingrenagar', 'Tingare Nagar', 'टिंगरे नगर'], 73.89366, 18.57664) -- OSM N2298617426
) area(name, aliases, lng, lat)
where city.slug = 'pune'
on conflict (city_id, name) do update
set representative_point = coalesce(locality.representative_point, excluded.representative_point),
    aliases = locality.aliases || array(
      select alias from unnest(excluded.aliases) as incoming(alias)
      where not (alias = any(locality.aliases))
    )
where locality.representative_point is null or not (locality.aliases @> excluded.aliases);

update private.localities locality
set aliases = locality.aliases || array(
  select alias from unnest(area.aliases) as incoming(alias)
  where not (alias = any(locality.aliases))
)
from private.cities city
cross join (values
  ('Charholi Budruk', array['Charholi', 'Charholi Bk']),
  ('Keshav Nagar', array['Keshavnagar', 'Kesav Nagar', 'Kesav Nagar Mundhwa']),
  ('Lohegaon', array['Lohgaon', 'Lohegoan', 'लोहगाव']),
  ('Mahalunge', array['Mhalunge']),
  ('Narayan Peth', array['Narayanpeth', 'नारायण पेठ']),
  ('Shukrawar Peth', array['Shukravar Peth', 'Shukrawarpeth', 'शुक्रवार पेठ']),
  ('Tathawade', array['Tathwade', 'Tathawade Gaon', 'ताथवडे'])
) area(name, aliases)
where city.slug = 'pune' and locality.city_id = city.id and locality.name = area.name
  and not (locality.aliases @> area.aliases);

-- The sale flag records the original classifier decision. Any rental signal keeps the row reviewable.
update private.ingest_items item
set stage = 'rejected_intent', would_auto_publish = false
where item.stage = 'extracted'
  and 'sale_candidate' = any(item.flags)
  and item.share_request_id is null
  and not exists (select 1 from private.share_requests request where request.ingest_item_id = item.id)
  and nullif(btrim(item.raw_text), '') is not null
  -- Keep the English signal list aligned with mentionsRentalIntent in normalize.ts.
  and regexp_replace(item.raw_text, '[[:punct:][:space:]]+', ' ', 'g')
    !~* '\m(rent(s|al|als|ed|ing)?|leas(e|es|ed|ing)|pgs?|p g|paying guests?|flat ?mates?|room ?mates?|sublet(ting)?|to let)\M'
  and item.raw_text !~ '(भाडे|भाड्याने|भाड्यासाठी)'
  and not (coalesce(item.extraction->'charges', '[]'::jsonb) @> '[{"type":"rent","state":"amount"}]');

-- Backfill only fresh, unambiguous extracted locality labels from Pune sources.
-- Keep them extracted and flagged for recheck so locality discovery grants no publish eligibility.
with locality_names as (
  select l.id, btrim(regexp_replace(lower(name.label), '[[:space:][:punct:]]+', ' ', 'g')) as label
  from private.localities l
  join private.cities city on city.id = l.city_id and city.slug = 'pune'
  cross join lateral unnest(array_prepend(l.name, l.aliases)) as name(label)
  where l.representative_point is not null and l.name not in ('Pune', 'Pimpri-Chinchwad')
), matched as (
  select item.id, min(name.id::text)::uuid as locality_id
  from private.ingest_items item
  join private.ingest_sources source on source.id = item.source_id
  join private.cities city on city.id = source.city_id and city.slug = 'pune'
  join locality_names name
    on name.label = btrim(regexp_replace(
      regexp_replace(lower(item.extraction->>'locality'),
        '[[:space:],]+pune([[:space:],]+maharashtra)?([[:space:],]+india)?[[:space:]]*$', ''),
      '[[:space:][:punct:]]+', ' ', 'g'
    ))
  where item.stage = 'extracted' and item.locality_id is null and item.share_request_id is null
    and item.seen_at > now() - interval '7 days' and item.purge_after > now()
    and 'locality_unmatched' = any(item.flags)
    and not (item.flags && array['sale_candidate', 'low_detail_no_rent'])
    and not private.synthetic_capture(source.handle, source.kind, item.canonical_url, item.raw_text)
    and not exists (select 1 from private.share_requests request where request.ingest_item_id = item.id)
  group by item.id
  having count(distinct name.id) = 1
)
update private.ingest_items item
set locality_id = matched.locality_id,
    flags = array_append(array_remove(item.flags, 'locality_unmatched'), 'locality_reprocess'),
    would_auto_publish = false
from matched
where item.id = matched.id and item.stage = 'extracted' and item.locality_id is null
  and item.share_request_id is null;

create or replace function public.curator_incomplete_ingest(p_include_test boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_curator(private.hunt_actor()) then
    raise exception using errcode='42501', message='Curator access required';
  end if;
  select coalesce(jsonb_agg(to_jsonb(recent) order by recent.seen_at desc, recent.id), '[]'::jsonb) into result from (
    select i.id, s.label as source, i.canonical_url, i.flags, i.seen_at, left(i.raw_text, 500) as excerpt,
      test_data.is_test
    from private.ingest_items i join private.ingest_sources s on s.id = i.source_id
    cross join lateral (
      select coalesce(i.canonical_url ~* 'example\.invalid', false)
        or coalesce((i.extraction->>'title') ~* '^\[?test(\]|[^[:alnum:]_]|$)', false) as is_test
    ) test_data
    where i.stage in ('extracted', 'failed') and i.share_request_id is null and i.purge_after > now()
      -- Keep the extracted outcome for analytics and hide aged sparse rows before taking the latest 100.
      and not (i.stage = 'extracted' and i.flags @> array['low_detail_no_rent']
        and i.seen_at <= now() - interval '7 days')
      and (p_include_test or not test_data.is_test)
    order by i.seen_at desc, i.id limit 100
  ) recent;
  return result;
end
$$;
