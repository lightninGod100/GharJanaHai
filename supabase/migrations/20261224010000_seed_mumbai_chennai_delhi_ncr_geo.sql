-- Seed Mumbai, Chennai and Delhi NCR for operator imports while public catalog access is disabled.
-- Coordinates use longitude first. OpenStreetMap contributors (ODbL):
-- https://www.openstreetmap.org/copyright
-- Metro line coverage checked against the operator networks:
-- https://mmrda.maharashtra.gov.in/en/division/metro-piu/overview
-- https://corporate.mmrcl.com/
-- https://chennaimetrorail.org/cmrl-profile/
-- https://delhimetrorail.com/pages/career/present-network
-- The existing nearest-station query provides the straight-line fallback in these cities.

insert into private.cities (id, slug, name, public_enabled, bounds)
values
  ('40000000-0000-4000-8000-000000000004', 'mumbai', 'Mumbai', false,
    extensions.st_makeenvelope(72.75, 18.88, 73.25, 19.35, 4326)),
  ('40000000-0000-4000-8000-000000000005', 'chennai', 'Chennai', false,
    extensions.st_makeenvelope(80.02, 12.78, 80.35, 13.25, 4326)),
  ('40000000-0000-4000-8000-000000000006', 'delhi_ncr', 'Delhi NCR', false,
    extensions.st_makeenvelope(76.85, 28.35, 77.60, 28.88, 4326))
on conflict (slug) do nothing;

-- Extend the ingest writer city policy. Public geo and catalog readers keep their public_enabled checks.
alter policy ingest_read_live_cities on private.cities
  using (public_enabled or slug in ('hyderabad', 'mumbai', 'chennai', 'delhi_ncr'));

-- Preserve the public homepage slug while looking up the canonical ingest slug.
create or replace function public.city_summary()
returns jsonb language sql stable security definer set search_path = '' as $$
  with counts as (
    select l.city_id, count(*) as live_count
    from private.catalog_entries e join private.localities l on l.id = e.locality_id
    group by l.city_id
  )
  select jsonb_agg(jsonb_build_object('slug', home.slug, 'name', coalesce(c.name, home.name),
    'public_enabled', coalesce(c.public_enabled, false), 'live_count', coalesce(counts.live_count, 0)) order by home.position)
  from (values (1, 'pune', 'Pune'), (2, 'bengaluru', 'Bengaluru'), (3, 'mumbai', 'Mumbai'),
    (4, 'hyderabad', 'Hyderabad'), (5, 'delhi-ncr', 'Delhi NCR'), (6, 'chennai', 'Chennai')) home(position, slug, name)
  left join private.cities c on c.slug = replace(home.slug, '-', '_')
  left join counts on counts.city_id = c.id
$$;

-- Mumbai uses the bare JB Nagar alias. Qualify the Bengaluru shorthand for Jeevan Bhima Nagar.
update private.localities l
set aliases = array_replace(l.aliases, 'JB Nagar', 'JB Nagar Bengaluru')
from private.cities c
where c.id = l.city_id and c.slug = 'bengaluru' and l.name = 'Indiranagar'
  and 'JB Nagar' = any(l.aliases);

insert into private.localities (city_id, name, aliases, representative_point)
select c.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities c cross join (values
  -- Mumbai western suburbs
  ('Andheri West', array['Andheri W']::text[], 72.83397, 19.11725), -- N884364390
  ('Andheri East', array['Andheri E', 'Andheri', 'JB Nagar']::text[], 72.85420, 19.11588), -- N702054777
  ('Bandra West', array['Bandra W', 'Bandra']::text[], 72.83027, 19.05834), -- N622267823
  ('Bandra East', array['Bandra E']::text[], 72.84981, 19.06166), -- N622267824
  ('Powai', array['Hiranandani Gardens', 'Powai Lake']::text[], 72.90735, 19.11872), -- N4759418251
  ('Goregaon West', array['Goregaon W', 'Goregaon']::text[], 72.84120, 19.16333), -- N702054743
  ('Goregaon East', array['Goregaon E']::text[], 72.85525, 19.16926), -- N1640244277
  ('Malad West', array['Malad W', 'Mindspace Malad', 'Malad']::text[], 72.84122, 19.18401), -- N1640203470
  ('Malad East', array['Malad E']::text[], 72.85632, 19.18602), -- N1640203468
  ('Kandivali West', array['Kandivali W', 'Kandivali']::text[], 72.83993, 19.20553), -- N702054798
  ('Kandivali East', array['Kandivali E']::text[], 72.86262, 19.20520), -- N245680983
  ('Borivali West', array['Borivali W', 'Borivali']::text[], 72.84581, 19.23104), -- Borivali West residential centre
  ('Borivali East', array['Borivali E']::text[], 72.86193, 19.22672), -- N1640203457
  ('Santacruz West', array['Santa Cruz West', 'Santacruz W', 'Santacruz']::text[], 72.83729, 19.08440), -- N622267826
  ('Santacruz East', array['Santa Cruz East', 'Santacruz E']::text[], 72.85186, 19.08092), -- Vakola residential centre
  ('Khar West', array['Khar W']::text[], 72.83371, 19.07246), -- N622267825
  ('Juhu', array['Juhu Tara Road', 'JVPD']::text[], 72.82753, 19.10702), -- N1640244289
  ('Versova', array['Versova Mumbai']::text[], 72.81873, 19.13098), -- N884466842
  ('Lokhandwala', array['Lokhandwala Complex Andheri']::text[], 72.82461, 19.14310), -- N1646850360
  ('Vile Parle West', array['Vile Parle W', 'Vile Parle']::text[], 72.84030, 19.10391), -- N1640244314
  ('Vile Parle East', array['Vile Parle E']::text[], 72.85123, 19.10269), -- Vile Parle East residential centre
  -- South and central Mumbai
  ('Lower Parel', array['Lower Parel West']::text[], 72.83032, 19.00299), -- N674751026
  ('Worli', array['Worli Sea Face']::text[], 72.81787, 19.01174), -- N674855624
  ('Dadar West', array['Dadar W', 'Dadar']::text[], 72.83822, 19.02389), -- N631537707
  ('Dadar East', array['Dadar E']::text[], 72.84813, 19.01822), -- Dadar East residential centre
  ('Prabhadevi', array['Prabha Devi']::text[], 72.82796, 19.01488), -- N674751024
  ('Matunga', array['Matunga East']::text[], 72.85208, 19.02616), -- N1288965355
  ('Mahim', array['Mahim West']::text[], 72.83983, 19.04231), -- N631525426
  ('Sion', array['Sion Mumbai']::text[], 72.86536, 19.04282), -- N537767524
  ('Chembur', array['Chembur East']::text[], 72.89797, 19.05482), -- N632314632
  ('Ghatkopar West', array['Ghatkopar W', 'Ghatkopar']::text[], 72.90480, 19.08974), -- N1640260030
  ('Ghatkopar East', array['Ghatkopar E']::text[], 72.91232, 19.08334), -- N1640260029
  ('Kurla', array['Kurla East', 'Kurla West']::text[], 72.87658, 19.06860), -- N1366008926
  ('Vikhroli', array['Vikroli', 'Vikhroli East', 'Vikhroli West']::text[], 72.93552, 19.11726), -- N1640260042
  ('Kanjurmarg', array['Kanjur Marg']::text[], 72.92260, 19.12899), -- N1640273576
  ('Bhandup', array['Bhandup East', 'Bhandup West']::text[], 72.93395, 19.14626), -- N1640273573
  ('Mulund West', array['Mulund W', 'Mulund']::text[], 72.95120, 19.17197), -- N4306945142
  ('Mulund East', array['Mulund E']::text[], 72.96104, 19.17047), -- N4306945141
  ('Wadala', array['Wadala East', 'Wadala West']::text[], 72.87593, 19.02692), -- N700688007
  ('Parel', array['Parel East']::text[], 72.84251, 19.00843), -- N1640253261
  ('Byculla', array['Byculla East', 'Byculla West']::text[], 72.83678, 18.97369), -- N715015488
  ('Colaba', array['Colaba Causeway']::text[], 72.82597, 18.91509), -- N1640184983
  ('Cuffe Parade', array['Cuff Parade']::text[], 72.81890, 18.91579), -- N9348211565
  ('Marine Lines', array['Marine Lines Mumbai']::text[], 72.82309, 18.94658), -- N528115484
  ('Malabar Hill', array['Malabar Hill Mumbai']::text[], 72.80337, 18.95816), -- N469318604
  ('Tardeo', array['Tardeo Mumbai']::text[], 72.82034, 18.97224), -- N1640185011
  ('Churchgate', array['Church Gate']::text[], 72.82714, 18.93193), -- N245654272
  ('BKC', array['Bandra Kurla Complex']::text[], 72.86572, 19.06712), -- N1640262758
  ('Chandivali', array['Chandivali Powai']::text[], 72.89458, 19.10915), -- N245671696
  ('Marol', array['Marol Naka']::text[], 72.87761, 19.11443), -- N5937381560
  ('Saki Naka', array['Sakinaka']::text[], 72.88284, 19.10821), -- N1640260039
  ('Chakala', array['Chakala Andheri']::text[], 72.86181, 19.11529), -- N245671999
  ('Oshiwara', array['Oshiwara Andheri']::text[], 72.83423, 19.15024), -- N884364415
  ('Jogeshwari', array['Jogeshwari East', 'Jogeshwari West']::text[], 72.83738, 19.13639), -- N702054821
  ('Dahisar', array['Dahisar East', 'Dahisar West']::text[], 72.86406, 19.24869), -- N1640244270
  ('Mira Road', array['Mira Road East']::text[], 72.86965, 19.28265), -- Mira Road East residential centre
  -- Thane and Navi Mumbai
  ('Thane West', array['Thane W', 'Thane']::text[], 72.97018, 19.19433), -- N619122241
  ('Ghodbunder Road', array['Ghodbunder Road Thane', 'GB Road Thane']::text[], 72.96793, 19.25346), -- Ghodbunder Road at Waghbil
  ('Hiranandani Estate Thane', array['Hiranandani Estate']::text[], 72.98207, 19.25493), -- N13967298170
  ('Majiwada', array['Majiwada Thane']::text[], 72.97849, 19.21303), -- N1643429085
  ('Vashi', array['Vashi Navi Mumbai']::text[], 72.99524, 19.07578), -- N619090921
  ('Nerul', array['Nerul Navi Mumbai']::text[], 73.02332, 19.03709), -- N5449635143
  ('Seawoods', array['Sea Woods', 'Seawoods Darave']::text[], 73.01651, 19.02086), -- Seawoods residential centre
  ('Kharghar', array['Khargar']::text[], 73.07351, 19.05253), -- N480053982
  ('Belapur', array['CBD Belapur']::text[], 73.03782, 19.01316), -- N7611368191
  ('Airoli', array['Airoli Navi Mumbai']::text[], 72.99671, 19.15827), -- N619112404
  ('Ghansoli', array['Ghansoli Navi Mumbai']::text[], 72.99951, 19.11933), -- N619109750
  ('Kopar Khairane', array['Koparkhairane', 'Koper Khairane']::text[], 73.00409, 19.10188), -- N5453475995
  ('Sanpada', array['Sanpada Navi Mumbai']::text[], 73.01168, 19.06073), -- N5449635141
  ('Juinagar', array['Jui Nagar']::text[], 73.01581, 19.04949), -- N7805993712
  ('Panvel', array['Old Panvel', 'New Panvel']::text[], 73.12219, 18.98952), -- N571736537
  ('Ulwe', array['Ulwe Navi Mumbai']::text[], 73.02153, 18.97078), -- N5453347548
  ('Kamothe', array['Kamothe Navi Mumbai']::text[], 73.09384, 19.01875), -- Kamothe residential centre
  ('Kalamboli', array['Kalamboli Navi Mumbai']::text[], 73.10348, 19.03583), -- N696848190
  ('Kalyan', array['Kalyan East', 'Kalyan West']::text[], 73.13665, 19.23967), -- N1600720971
  ('Dombivli', array['Dombivali', 'Dombivli East', 'Dombivli West']::text[], 73.09103, 19.21486), -- N10247312860
  ('Navi Mumbai', array['New Mumbai']::text[], 73.01985, 19.03083) -- N619091882
) v(name, aliases, lng, lat)
where c.slug = 'mumbai'
on conflict (city_id, name) do nothing;

insert into private.localities (city_id, name, aliases, representative_point)
select c.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities c cross join (values
  -- Central and south Chennai
  ('Adyar', array['Adyar Chennai']::text[], 80.25778, 13.00645), -- N249497711
  ('Besant Nagar', array['Besant Nagar Chennai']::text[], 80.26823, 12.99969), -- N249497705
  ('Thiruvanmiyur', array['Tiruvanmiyur']::text[], 80.26442, 12.98589), -- N249497808
  ('Velachery', array['Velacheri']::text[], 80.22121, 12.97553), -- Velachery residential centre
  ('Guindy', array['Guindy Industrial Estate']::text[], 80.22036, 13.00871), -- N249497729
  ('T Nagar', array['Thyagaraya Nagar', 'Thiyagaraya Nagar']::text[], 80.23358, 13.03859), -- N12255801857
  ('Mylapore', array['Mylapur']::text[], 80.27002, 13.03165), -- N247677540
  ('Alwarpet', array['Alwar Pet']::text[], 80.25455, 13.03386), -- N243053506
  ('Nungambakkam', array['Nungambakam']::text[], 80.24049, 13.06206), -- N247688962
  ('Kodambakkam', array['Kodambakam']::text[], 80.22428, 13.04921), -- N247689032
  ('Vadapalani', array['Vadapazhani']::text[], 80.21367, 13.05216), -- Vadapalani residential centre
  ('Anna Nagar', array['Anna Nagar Chennai', 'Anna Nagar West Chennai']::text[], 80.20734, 13.08825), -- N248559557
  ('Kilpauk', array['Kilpak']::text[], 80.23799, 13.08321), -- N252300596
  ('Egmore', array['Egmore Chennai']::text[], 80.25769, 13.07283), -- N247689846
  ('Royapettah', array['Royapetta']::text[], 80.26397, 13.05547), -- N247689739
  ('Triplicane', array['Thiruvallikeni']::text[], 80.27507, 13.06043), -- N247689792
  ('Gopalapuram', array['Gopalapuram Chennai']::text[], 80.25820, 13.04973), -- N243059957
  ('Teynampet', array['Teynampettai']::text[], 80.24985, 13.04432), -- N243059228
  ('Saidapet', array['Saidapettai']::text[], 80.22395, 13.02082), -- N247689106
  ('Ashok Nagar Chennai', array['Ashok Nagar Chennai Metro']::text[], 80.21457, 13.03593), -- N247689098
  ('KK Nagar Chennai', array['Kalaignar Karunanidhi Nagar', 'K K Nagar Chennai']::text[], 80.19958, 13.04109), -- KK Nagar residential centre
  ('Saligramam', array['Saligramam Chennai']::text[], 80.20373, 13.05699), -- N248420921
  ('Valasaravakkam', array['Valasaravakam']::text[], 80.17521, 13.04302), -- N294073565
  ('Porur', array['Porur Chennai']::text[], 80.15829, 13.03246), -- N243327790
  ('Ramapuram', array['Ramapuram Chennai']::text[], 80.17891, 13.03142), -- N290747585
  ('Nandambakkam', array['Nandambakkam Chennai']::text[], 80.19119, 13.01665), -- N294073575
  ('Manapakkam', array['Manappakkam']::text[], 80.17449, 13.01475), -- N294073596
  ('Alandur', array['Alandur Chennai']::text[], 80.20270, 13.00404), -- Alandur residential centre
  ('St Thomas Mount', array['Saint Thomas Mount', 'Parangimalai']::text[], 80.19673, 13.00602), -- N5344512054
  ('Nanganallur', array['Nanganalloor']::text[], 80.18490, 12.98012), -- N278512528
  ('Madipakkam', array['Madippakkam']::text[], 80.20013, 12.96113), -- N278544356
  ('Pallikaranai', array['Pallikkaranai']::text[], 80.20777, 12.93047), -- N964604382
  ('Medavakkam', array['Medavakam']::text[], 80.18722, 12.92021), -- N256197949
  -- IT and coastal corridors
  ('Perungudi', array['Perungudi OMR']::text[], 80.24181, 12.97102), -- N257439179
  ('Taramani', array['Tharamani']::text[], 80.24041, 12.98491), -- N325198962
  ('Thoraipakkam', array['Thuraipakkam', 'Okkiyam Thoraipakkam']::text[], 80.24071, 12.95019), -- N257439176
  ('Karapakkam', array['Karappakkam']::text[], 80.23066, 12.91775), -- N306115629
  ('Sholinganallur', array['Sholinganalloor', 'Solinganallur']::text[], 80.23069, 12.89814), -- N256197959
  ('Semmencherry', array['Semmancheri', 'Semmanchery']::text[], 80.21834, 12.86471), -- Semmencherry residential centre
  ('Navalur', array['Navallur']::text[], 80.22722, 12.84559), -- N308875320
  ('Siruseri', array['Siruseri SIPCOT']::text[], 80.20343, 12.83677), -- N335755198
  ('Kelambakkam', array['Kelambakam']::text[], 80.21999, 12.78714), -- N297473137
  ('Padur', array['Padur OMR']::text[], 80.22404, 12.80522), -- N9942141872
  ('Old Mahabalipuram Road', array['OMR Road', 'OMR Chennai', 'Rajiv Gandhi Salai']::text[], 80.23575, 12.94692), -- Near Thoraipakkam
  ('ECR', array['East Coast Road Chennai']::text[], 80.25073, 12.90727), -- East Coast Road south of Injambakkam
  ('Neelankarai', array['Neelangarai']::text[], 80.25747, 12.94550), -- N306114285
  ('Palavakkam', array['Palavakkam ECR']::text[], 80.25603, 12.95999), -- N306113540
  ('Injambakkam', array['Injambakkam ECR']::text[], 80.25129, 12.91894), -- N306115800
  -- GST Road, west and north Chennai
  ('Tambaram', array['Tambaram East', 'Tambaram West']::text[], 80.11505, 12.92453), -- N256196848
  ('Chromepet', array['Chrompet']::text[], 80.13564, 12.94968), -- N256197927
  ('Pallavaram', array['Pallavapuram']::text[], 80.14512, 12.96547), -- N256197928
  ('Selaiyur', array['Selaiyur Tambaram']::text[], 80.13795, 12.91781), -- N256197930
  ('Perungalathur', array['Perungulathur']::text[], 80.08833, 12.90525), -- N256203139
  ('Guduvanchery', array['Guduvancheri', 'Guduvancherry']::text[], 80.06068, 12.84395), -- N1180849778
  ('Ambattur', array['Ambattur Industrial Estate']::text[], 80.16396, 13.10557), -- N262308390
  ('Mogappair', array['Mogappair East', 'Mogappair West']::text[], 80.18408, 13.08351), -- N262308391
  ('Korattur', array['Korattur Chennai']::text[], 80.18463, 13.11155), -- N262308395
  ('Avadi', array['Avadi Chennai']::text[], 80.09357, 13.11901), -- N245617971
  ('Perambur', array['Perambur Chennai']::text[], 80.24202, 13.11272), -- N248560758
  ('Kolathur', array['Kolathur Chennai']::text[], 80.21019, 13.12363), -- N402342603
  ('Villivakkam', array['Villivakam']::text[], 80.20904, 13.10405), -- N248559761
  ('Madhavaram', array['Madavaram']::text[], 80.23251, 13.14136), -- N321661517
  ('Thiruvottiyur', array['Tiruvottiyur', 'Thiruvottriyur']::text[], 80.30065, 13.15657), -- N393784007
  ('Tondiarpet', array['Tondiarpettai']::text[], 80.28958, 13.12777), -- N282001734
  ('Koyambedu', array['Koyembedu']::text[], 80.19938, 13.06937), -- Koyambedu locality centre
  ('Arumbakkam', array['Arumbakam']::text[], 80.20813, 13.07437), -- N248559495
  ('Choolaimedu', array['Choolaimedu Chennai']::text[], 80.22517, 13.06133), -- N247975147
  ('Shenoy Nagar Chennai', array['Shenoy Nagar Metro Chennai']::text[], 80.22725, 13.07867), -- N252299890
  ('Aminjikarai', array['Aminjikaray']::text[], 80.22055, 13.07214), -- N248559479
  ('Poonamallee', array['Poonamalle', 'Poovirundhavalli']::text[], 80.10069, 13.04174) -- N243327788
) v(name, aliases, lng, lat)
where c.slug = 'chennai'
on conflict (city_id, name) do nothing;

insert into private.localities (city_id, name, aliases, representative_point)
select c.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities c cross join (values
  -- Delhi
  ('Hauz Khas', array['Hauz Khas Village']::text[], 77.19481, 28.55360), -- N332002754
  ('Saket', array['Saket Delhi']::text[], 77.21373, 28.52441), -- N312102942
  ('Malviya Nagar', array['Malviya Nagar Delhi']::text[], 77.21245, 28.53392), -- N312921211
  ('Greater Kailash', array['Greater Kailash 1', 'Greater Kailash 2', 'GK 1 Delhi', 'GK 2 Delhi']::text[], 77.24383, 28.55585), -- N939270509
  ('Green Park', array['Green Park Delhi']::text[], 77.20387, 28.55644), -- N939278431
  ('Safdarjung Enclave', array['Safdarjung Enclave Delhi']::text[], 77.19256, 28.56502), -- N423735535
  ('Lajpat Nagar', array['Lajpat Nagar Delhi']::text[], 77.24329, 28.56609), -- N10815131003
  ('Defence Colony Delhi', array['Defence Colony New Delhi', 'Defense Colony Delhi']::text[], 77.23304, 28.57136), -- N2798408963
  ('South Extension', array['South Ex Delhi', 'South Extension 1', 'South Extension 2']::text[], 77.22219, 28.56811), -- N10815131004
  ('Kalkaji', array['Kalka Ji']::text[], 77.25880, 28.54695), -- N2716742209
  ('CR Park', array['Chittaranjan Park', 'C R Park']::text[], 77.25165, 28.53769), -- N10815209842
  ('Nehru Place', array['Nehru Place Delhi']::text[], 77.25175, 28.55144), -- W153160829
  ('Vasant Kunj', array['Vasant Kunj Delhi']::text[], 77.15413, 28.52925), -- N312921210
  ('Munirka', array['Munirka Delhi']::text[], 77.17108, 28.55489), -- N2707129357
  ('RK Puram', array['R K Puram', 'Rama Krishna Puram']::text[], 77.17465, 28.56569), -- N325522712
  ('Chanakyapuri', array['Chanakya Puri']::text[], 77.18852, 28.59468), -- N563659578
  ('Connaught Place', array['Rajiv Chowk', 'Connaught Circus']::text[], 77.21938, 28.63177), -- N561299050
  ('Karol Bagh', array['Karolbagh']::text[], 77.18902, 28.65300), -- N2711124358
  ('Patel Nagar Delhi', array['Patel Nagar New Delhi', 'West Patel Nagar Delhi', 'East Patel Nagar Delhi']::text[], 77.16436, 28.64962), -- N10815131304
  ('Rajouri Garden', array['Rajori Garden']::text[], 77.12393, 28.64511), -- N2696397488
  ('Janakpuri', array['Janak Puri']::text[], 77.08748, 28.62193), -- N2303440249
  ('Dwarka Delhi', array['Dwarka New Delhi', 'Dwarka Sub City']::text[], 77.04294, 28.60072), -- N2203010089
  ('Uttam Nagar', array['Uttam Nagar Delhi']::text[], 77.06111, 28.62152), -- N7840142234
  ('Vikaspuri', array['Vikas Puri']::text[], 77.07314, 28.63864), -- N2632558260
  ('Punjabi Bagh', array['Punjabi Bagh Delhi']::text[], 77.13246, 28.66895), -- N2708141115
  ('Paschim Vihar', array['Paschim Vihar Delhi']::text[], 77.09596, 28.66958), -- N599901342
  ('Pitampura', array['Pitam Pura']::text[], 77.13010, 28.69951), -- N1825589663
  ('Rohini', array['Rohini Delhi']::text[], 77.11707, 28.71621), -- N728320168
  ('Shalimar Bagh', array['Shalimar Bagh Delhi']::text[], 77.16119, 28.70813), -- N10815161265
  ('Model Town Delhi', array['Model Town New Delhi']::text[], 77.18852, 28.70733), -- N2823844128
  ('Mukherjee Nagar', array['Mukherji Nagar']::text[], 77.21439, 28.71444), -- N13923360131
  ('Civil Lines Delhi', array['Civil Lines New Delhi']::text[], 77.22260, 28.68069), -- N10818928354
  ('Kamla Nagar Delhi', array['Kamala Nagar Delhi', 'Kamla Nagar New Delhi']::text[], 77.20395, 28.68068), -- N2823928902
  ('Mayur Vihar', array['Mayur Vihar Phase 1', 'Mayur Vihar Phase 2', 'Mayur Vihar Phase 3', 'New Ashok Nagar']::text[], 77.29263, 28.60986), -- N10815246204
  ('Preet Vihar', array['Preet Vihar Delhi']::text[], 77.28993, 28.63538), -- N10815246199
  ('Laxmi Nagar Delhi', array['Lakshmi Nagar Delhi', 'Laxmi Nagar New Delhi']::text[], 77.27513, 28.63602), -- N10815246200
  ('Patparganj', array['Patpar Ganj']::text[], 77.29056, 28.61159), -- N2812726578
  ('IP Extension', array['I P Extension', 'Indraprastha Extension']::text[], 77.30676, 28.63052), -- N10815246198
  ('Shahdara', array['Shahdara Delhi']::text[], 77.29035, 28.67730), -- N944841270
  ('Chattarpur', array['Chhatarpur', 'Chhattarpur']::text[], 77.18125, 28.49714), -- N412743371
  ('Mehrauli', array['Mehrauli Delhi']::text[], 77.17832, 28.52183), -- N312921217
  ('Okhla', array['Okhla Industrial Area']::text[], 77.27808, 28.55972), -- N7788133646
  ('Jasola', array['Jasola Vihar']::text[], 77.29197, 28.54685), -- N1868602822
  ('Sarita Vihar', array['Sarita Vihar Delhi']::text[], 77.29352, 28.53348), -- N2716596276
  ('New Friends Colony', array['NFC Delhi']::text[], 77.26976, 28.56710), -- N939182607
  ('Vasundhara Enclave', array['Vasundhara Enclave Delhi']::text[], 77.31680, 28.60070), -- N7138534311
  -- Gurugram
  ('DLF Phase 1', array['DLF Phase I', 'DLF City Phase 1']::text[], 77.09019, 28.47652), -- N2719341968
  ('DLF Phase 2', array['DLF Phase II', 'DLF City Phase 2']::text[], 77.08461, 28.48390), -- N2721114544
  ('DLF Phase 3', array['DLF Phase III', 'DLF City Phase 3']::text[], 77.10435, 28.49408), -- N592923565
  ('DLF Phase 4', array['DLF Phase IV', 'DLF City Phase 4']::text[], 77.08172, 28.47071), -- N2720471003
  ('DLF Phase 5', array['DLF Phase V', 'DLF City Phase 5', 'DLF5']::text[], 77.09374, 28.44716), -- N2727168888
  ('Cyber City', array['DLF Cyber City', 'Cyber Hub Gurgaon', 'Cyber Hub Gurugram']::text[], 77.09180, 28.49731), -- N2727388994
  ('Sushant Lok', array['Sushant Lok 1', 'Sushant Lok I']::text[], 77.07699, 28.47415), -- N312920685
  ('Golf Course Road Gurgaon', array['Golf Course Road Gurugram']::text[], 77.09908, 28.45028), -- Golf Course Road near Sector 53
  ('Golf Course Extension Road', array['Golf Course Ext Road', 'Golf Course Extension Gurgaon']::text[], 77.07440, 28.41450), -- Golf Course Extension Road near Sector 65
  ('Sohna Road', array['Sohna Road Gurgaon', 'Sohna Road Gurugram']::text[], 77.04236, 28.41498), -- Sohna Road near Sector 48
  ('South City 1', array['South City I Gurgaon', 'South City 1 Gurugram']::text[], 77.06121, 28.45974), -- N312921205
  ('South City 2', array['South City II Gurgaon', 'South City 2 Gurugram']::text[], 77.05373, 28.41669), -- South City 2 residential centre
  ('Nirvana Country', array['Nirvana Country Gurgaon']::text[], 77.06849, 28.41028), -- N10895371698
  ('Palam Vihar', array['Palam Vihar Gurugram']::text[], 77.03647, 28.51160), -- N325428810
  ('Udyog Vihar', array['Udyog Vihar Gurgaon']::text[], 77.08397, 28.50482), -- N325428704
  ('MG Road Gurgaon', array['MG Road Gurugram', 'Gurgaon MG Road', 'Gurugram MG Road', 'MG Road Metro']::text[], 77.07888, 28.48016), -- MG Road between MG Road and Sikanderpur stations
  ('Sector 14 Gurgaon', array['Sector 14 Gurugram', 'Gurgaon Sector 14', 'Gurugram Sector 14']::text[], 77.04718, 28.47378), -- N312920687
  ('Sector 22 Gurgaon', array['Sector 22 Gurugram', 'Gurgaon Sector 22', 'Gurugram Sector 22']::text[], 77.06552, 28.50632), -- N2733423606
  ('Sector 23 Gurgaon', array['Sector 23 Gurugram', 'Gurgaon Sector 23', 'Gurugram Sector 23']::text[], 77.05301, 28.51032), -- N2733423609
  ('Sector 43 Gurgaon', array['Sector 43 Gurugram', 'Gurgaon Sector 43', 'Gurugram Sector 43']::text[], 77.08589, 28.45487), -- N2721769300
  ('Sector 45 Gurgaon', array['Sector 45 Gurugram', 'Gurgaon Sector 45', 'Gurugram Sector 45']::text[], 77.06635, 28.44490), -- N2718842434
  ('Sector 49 Gurgaon', array['Sector 49 Gurugram', 'Gurgaon Sector 49', 'Gurugram Sector 49']::text[], 77.04984, 28.41289), -- N2735951204
  ('Sector 56 Gurgaon', array['Sector 56 Gurugram', 'Gurgaon Sector 56', 'Gurugram Sector 56']::text[], 77.09852, 28.42532), -- N312921203
  ('Sector 57 Gurgaon', array['Sector 57 Gurugram', 'Gurgaon Sector 57', 'Gurugram Sector 57']::text[], 77.08045, 28.42325), -- N448276344
  ('Sector 65 Gurgaon', array['Sector 65 Gurugram', 'Gurgaon Sector 65', 'Gurugram Sector 65']::text[], 77.06959, 28.40302), -- N2735984416
  ('Sector 67 Gurgaon', array['Sector 67 Gurugram', 'Gurgaon Sector 67', 'Gurugram Sector 67']::text[], 77.05980, 28.38641), -- N2735984435
  ('Sector 82 Gurgaon', array['Sector 82 Gurugram', 'Gurgaon Sector 82', 'Gurugram Sector 82']::text[], 76.95888, 28.39311), -- N2735835409
  ('New Gurgaon', array['New Gurugram']::text[], 76.94863, 28.40581), -- New Gurgaon near Sector 83
  -- Noida, Greater Noida, Ghaziabad and Faridabad
  ('Sector 15 Noida', array['Noida Sector 15']::text[], 77.31140, 28.58429), -- Sector 15 residential centre
  ('Sector 18 Noida', array['Noida Sector 18']::text[], 77.32289, 28.57054), -- N10815305930
  ('Sector 62 Noida', array['Noida Sector 62', 'Electronic City Metro']::text[], 77.36435, 28.62114), -- N10811810934
  ('Sector 63 Noida', array['Noida Sector 63']::text[], 77.39030, 28.62114), -- Sector 63 industrial and office area
  ('Sector 75 Noida', array['Noida Sector 75']::text[], 77.37685, 28.57513), -- Sector 75 residential centre
  ('Sector 76 Noida', array['Noida Sector 76']::text[], 77.38237, 28.56725), -- Sector 76 residential centre
  ('Sector 77 Noida', array['Noida Sector 77']::text[], 77.38792, 28.56461), -- Sector 77 residential centre
  ('Sector 78 Noida', array['Noida Sector 78']::text[], 77.38572, 28.55599), -- Sector 78 residential centre
  ('Sector 125 Noida', array['Noida Sector 125']::text[], 77.33453, 28.54398), -- Sector 125 near Amity University
  ('Sector 128 Noida', array['Noida Sector 128']::text[], 77.36601, 28.51762), -- Sector 128 residential centre
  ('Sector 137 Noida', array['Noida Sector 137']::text[], 77.41411, 28.50818), -- Sector 137 residential centre
  ('Sector 142 Noida', array['Noida Sector 142']::text[], 77.40601, 28.50017), -- Sector 142 employment and residential area
  ('Noida Extension', array['Greater Noida West', 'Noida Ext']::text[], 77.42543, 28.61048), -- N13040541863
  ('Greater Noida', array['Greater Noida City']::text[], 77.51376, 28.46707), -- N712869911
  ('Indirapuram', array['Indira Puram']::text[], 77.36854, 28.63986), -- W536967391
  ('Vaishali Ghaziabad', array['Vaishali NCR', 'Ghaziabad Vaishali']::text[], 77.33469, 28.64716), -- N10811714127
  ('Crossing Republik', array['Crossings Republik']::text[], 77.43529, 28.62836), -- W504502246
  ('Faridabad', array['Faridabad Haryana']::text[], 77.31056, 28.40315), -- N3582568815
  ('Ghaziabad', array['Ghaziabad City']::text[], 77.41204, 28.67115) -- N2521085873
) v(name, aliases, lng, lat)
where c.slug = 'delhi_ncr'
on conflict (city_id, name) do nothing;

insert into private.hubs (city_id, slug, name, point, sort_order)
select c.id, v.slug, v.name, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), v.ordinal
from private.cities c cross join (values
  ('mum-bkc', 'BKC', 72.86762, 19.06311, 1),
  ('mum-lower-parel-worli', 'Lower Parel / Worli', 72.82342, 18.99465, 2),
  ('mum-andheri-seepz', 'Andheri East / SEEPZ', 72.87786, 19.12202, 3),
  ('mum-powai', 'Powai / Hiranandani', 72.91156, 19.11970, 4),
  ('mum-mindspace-malad', 'Goregaon / Mindspace Malad', 72.83119, 19.17591, 5),
  ('mum-nariman-point', 'Nariman Point / Fort', 72.82395, 18.92644, 6),
  ('mum-airoli-mindspace', 'Navi Mumbai / Airoli Mindspace', 72.99613, 19.16462, 7),
  ('mum-vashi-turbhe', 'Vashi / Turbhe', 73.00129, 19.07104, 8),
  ('mum-wagle-estate', 'Thane Wagle Estate', 72.95746, 19.19386, 9),
  ('mum-vikhroli-kanjurmarg', 'Vikhroli / Kanjurmarg', 72.92219, 19.10764, 10)
) v(slug, name, lng, lat, ordinal)
where c.slug = 'mumbai'
on conflict (slug) do nothing;

insert into private.hubs (city_id, slug, name, point, sort_order)
select c.id, v.slug, v.name, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), v.ordinal
from private.cities c cross join (values
  ('chn-tidel-park', 'Tidel Park / Taramani', 80.24851, 12.98902, 1),
  ('chn-elcot-omr', 'Sholinganallur / ELCOT OMR', 80.22662, 12.90091, 2),
  ('chn-siruseri-sipcot', 'Siruseri SIPCOT', 80.22216, 12.82156, 3),
  ('chn-guindy-olympia', 'Guindy / Olympia Tech Park', 80.20573, 13.01450, 4),
  ('chn-porur-dlf', 'Porur / DLF IT Park', 80.18194, 13.02088, 5),
  ('chn-kandanchavadi', 'Perungudi / Kandanchavadi', 80.24675, 12.96957, 6),
  ('chn-ambattur-it-park', 'Anna Nagar / Ambattur IT Park', 80.16698, 13.10012, 7),
  ('chn-nungambakkam-cbd', 'Nungambakkam / T Nagar CBD', 80.24291, 13.05541, 8),
  ('chn-velachery', 'Velachery', 80.22232, 12.98169, 9),
  ('chn-tambaram-mepz', 'Tambaram / MEPZ', 80.12497, 12.93893, 10)
) v(slug, name, lng, lat, ordinal)
where c.slug = 'chennai'
on conflict (slug) do nothing;

insert into private.hubs (city_id, slug, name, point, sort_order)
select c.id, v.slug, v.name, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), v.ordinal
from private.cities c cross join (values
  ('ncr-cyber-city', 'Cyber City Gurgaon', 77.08986, 28.49502, 1),
  ('ncr-golf-course-road', 'Golf Course Road Gurgaon', 77.10256, 28.44815, 2),
  ('ncr-udyog-vihar', 'Udyog Vihar Gurgaon', 77.07743, 28.50479, 3),
  ('ncr-sohna-road', 'Sohna Road Gurgaon', 77.04803, 28.41272, 4),
  ('ncr-noida-sector-62', 'Noida Sector 62', 77.36732, 28.61951, 5),
  ('ncr-noida-film-city', 'Noida Sector 18 / Film City', 77.32255, 28.56880, 6),
  ('ncr-noida-expressway', 'Noida Expressway Sector 125-142', 77.37908, 28.50355, 7),
  ('ncr-connaught-place', 'Connaught Place', 77.21769, 28.63142, 8),
  ('ncr-nehru-place-okhla', 'Nehru Place / Okhla', 77.25152, 28.54873, 9),
  ('ncr-aerocity-dwarka', 'Aerocity / Dwarka', 77.12096, 28.55068, 10)
) v(slug, name, lng, lat, ordinal)
where c.slug = 'delhi_ncr'
on conflict (slug) do nothing;

alter table private.metro_stations
  drop constraint metro_stations_line_check,
  add constraint metro_stations_line_check check (line in (
    'Purple Line', 'Aqua Line', 'Purple & Aqua Line',
    'Green Line', 'Yellow Line', 'Pink Line',
    'Purple & Green Line', 'Green & Yellow Line', 'Yellow & Pink Line',
    'Red Line', 'Blue Line', 'Red & Blue Line', 'Red & Green Line', 'Blue & Green Line',
    'Line 1', 'Line 2A', 'Line 2A & 7', 'Line 7',
    'Magenta Line', 'Violet Line', 'Rapid Metro', 'Yellow & Rapid Metro',
    'Blue & Yellow Line', 'Yellow & Magenta Line', 'Yellow & Violet Line',
    'Red, Yellow & Violet Line', 'Blue & Pink Line', 'Blue & Magenta Line',
    'Magenta & Violet Line', 'Pink & Violet Line', 'Pink & Red Line'
  ));

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, v.slug, v.name, v.line, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), true
from private.cities c cross join (values
  -- Line 1
  ('mum-versova', 'Versova', 'Line 1', 72.82139, 19.13028), -- N623881991
  ('mum-d-n-nagar', 'D N Nagar', 'Line 1', 72.83081, 19.12818), -- N623881914
  ('mum-azad-nagar', 'Azad Nagar', 'Line 1', 72.83827, 19.12681), -- N3389150482
  ('mum-andheri', 'Andheri', 'Line 1', 72.84948, 19.12004), -- N3389150481
  ('mum-western-express-highway', 'Western Express Highway', 'Line 1', 72.85698, 19.11556), -- N3389150483
  ('mum-chakala', 'Chakala', 'Line 1', 72.86824, 19.11191), -- N3389210700
  ('mum-airport-road', 'Airport Road', 'Line 1', 72.87480, 19.10991), -- N3175794769
  ('mum-marol-naka-line-1', 'Marol Naka Line 1', 'Line 1', 72.88011, 19.10795), -- N3175794775
  ('mum-saki-naka', 'Saki Naka', 'Line 1', 72.88851, 19.10322), -- N3389210701
  ('mum-asalpha', 'Asalpha', 'Line 1', 72.89541, 19.09610), -- N3389249957
  ('mum-jagruti-nagar', 'Jagruti Nagar', 'Line 1', 72.90260, 19.09217), -- N3175794773
  ('mum-ghatkopar', 'Ghatkopar', 'Line 1', 72.90812, 19.08629), -- N3175794772
  -- Line 2A & 7
  ('mum-dahisar-east', 'Dahisar East', 'Line 2A & 7', 72.86732, 19.25158), -- N9630752979
  -- Line 2A
  ('mum-anand-nagar', 'Anand Nagar', 'Line 2A', 72.86599, 19.25724), -- N9630642180
  ('mum-kandarpada-rushi-sankul', 'Kandarpada (Rushi Sankul)', 'Line 2A', 72.85065, 19.25660), -- N9630642177
  ('mum-mandapeshwar', 'Mandapeshwar', 'Line 2A', 72.84576, 19.24958), -- N5777542729
  ('mum-eksar', 'Eksar', 'Line 2A', 72.84352, 19.24041), -- N9630642174
  ('mum-borivali-west', 'Borivali West', 'Line 2A', 72.84088, 19.23139), -- N9495487058
  ('mum-shimpoli-pahadi-eksar', 'Shimpoli (Pahadi Eksar)', 'Line 2A', 72.84096, 19.22283), -- N5777542701
  ('mum-kandivali-west', 'Kandivali West', 'Line 2A', 72.83733, 19.21398), -- N5777542693
  ('mum-dahanukarwadi', 'Dahanukarwadi', 'Line 2A', 72.83482, 19.20620), -- N9630642168
  ('mum-valnai', 'Valnai', 'Line 2A', 72.83383, 19.19682), -- N5777542679
  ('mum-malad-west', 'Malad West', 'Line 2A', 72.83588, 19.18529), -- N5777542670
  ('mum-lower-malad', 'Lower Malad', 'Line 2A', 72.83649, 19.17309), -- N5777542659
  ('mum-bangur-nagar-pahadi-goregaon', 'Bangur Nagar (Pahadi Goregaon)', 'Line 2A', 72.83489, 19.16175), -- N12196197981
  ('mum-goregaon-west', 'Goregaon West', 'Line 2A', 72.83574, 19.15303), -- N5777542640
  ('mum-oshiwara', 'Oshiwara', 'Line 2A', 72.83395, 19.14602), -- N5777542631
  ('mum-lower-oshiwara', 'Lower Oshiwara', 'Line 2A', 72.83173, 19.14072), -- N10576726750
  ('mum-andheri-west', 'Andheri West', 'Line 2A', 72.83147, 19.12917), -- N5777542614
  -- Aqua Line
  ('mum-aarey-jvlr', 'Aarey JVLR', 'Aqua Line', 72.88420, 19.13105), -- N12074903239
  ('mum-seepz', 'SEEPZ', 'Aqua Line', 72.87327, 19.12529), -- N12074903238
  ('mum-midc-andheri', 'MIDC Andheri', 'Aqua Line', 72.87421, 19.11729), -- N12074903236
  ('mum-marol-naka-aqua', 'Marol Naka Aqua', 'Aqua Line', 72.87869, 19.10828), -- N12074903233
  ('mum-csmia-t2', 'CSMIA T2', 'Aqua Line', 72.87367, 19.10216), -- N12074903232
  ('mum-sahar-road', 'Sahar Road', 'Aqua Line', 72.86471, 19.10206), -- N12074903230
  ('mum-csmia-t1', 'CSMIA T1', 'Aqua Line', 72.85308, 19.09362), -- N12074903228
  ('mum-santacruz', 'Santacruz', 'Aqua Line', 72.84714, 19.07874), -- N12074903226
  ('mum-bandra-colony', 'Bandra Colony', 'Aqua Line', 72.84984, 19.06931), -- N12074903224
  ('mum-bandra-kurla-complex', 'Bandra Kurla Complex', 'Aqua Line', 72.85496, 19.06023), -- N12074903222
  ('mum-dharavi', 'Dharavi', 'Aqua Line', 72.84942, 19.04615), -- N5221297188
  ('mum-shitala-devi-mandir', 'Shitala Devi Mandir', 'Aqua Line', 72.84204, 19.03832), -- N5221297196
  ('mum-dadar', 'Dadar', 'Aqua Line', 72.83905, 19.02335), -- N5221297205
  ('mum-siddhivinayak', 'Siddhivinayak', 'Aqua Line', 72.83056, 19.01596), -- N5221295394
  ('mum-worli', 'Worli', 'Aqua Line', 72.81929, 19.00860), -- N5221295399
  ('mum-acharya-atre-chowk', 'Acharya Atre Chowk', 'Aqua Line', 72.81774, 18.99783), -- N5221297425
  ('mum-science-centre', 'Science Centre', 'Aqua Line', 72.82138, 18.99090), -- N5221297427
  ('mum-mahalaxmi', 'Mahalaxmi', 'Aqua Line', 72.82542, 18.97945), -- N5221297435
  ('mum-jagannath-shankar-sheth', 'Jagannath Shankar Sheth', 'Aqua Line', 72.82120, 18.96998), -- N5221297443
  ('mum-grant-road', 'Grant Road', 'Aqua Line', 72.81807, 18.96321), -- N5221297448
  ('mum-girgaon', 'Girgaon', 'Aqua Line', 72.82223, 18.95213), -- N5221295402
  ('mum-kalbadevi', 'Kalbadevi', 'Aqua Line', 72.82720, 18.94635), -- N5221297463
  ('mum-csmt', 'CSMT', 'Aqua Line', 72.83190, 18.94087), -- N13207029321
  ('mum-hutatma-chowk', 'Hutatma Chowk', 'Aqua Line', 72.83252, 18.93417), -- N5221295404
  ('mum-churchgate', 'Churchgate', 'Aqua Line', 72.82696, 18.93148), -- N5221297484
  ('mum-vidhan-bhavan', 'Vidhan Bhavan', 'Aqua Line', 72.82555, 18.92481), -- N5221297488
  ('mum-cuffe-parade', 'Cuffe Parade', 'Aqua Line', 72.82075, 18.91354), -- N5221297495
  -- Line 7
  ('mum-ovaripada', 'Ovaripada', 'Line 7', 72.86415, 19.24295), -- N9630752989
  ('mum-rashtriya-udyan', 'Rashtriya Udyan', 'Line 7', 72.86311, 19.23462), -- N9630752997
  ('mum-devipada', 'Devipada', 'Line 7', 72.86419, 19.22433), -- N9630753003
  ('mum-magathane', 'Magathane', 'Line 7', 72.86675, 19.21711), -- N9630753005
  ('mum-poisar-mahindra-mahindra', 'Poisar (Mahindra & Mahindra)', 'Line 7', 72.86330, 19.20379), -- N9630753015
  ('mum-akurli', 'Akurli', 'Line 7', 72.86060, 19.19832), -- N9630758723
  ('mum-kurar', 'Kurar', 'Line 7', 72.85849, 19.18710), -- N9630758737
  ('mum-dindoshi', 'Dindoshi', 'Line 7', 72.85827, 19.17976), -- N9630758744
  ('mum-aarey', 'Aarey', 'Line 7', 72.85879, 19.16954), -- N9630758755
  ('mum-goregaon-east', 'Goregaon East', 'Line 7', 72.85656, 19.15242), -- N10576622726
  ('mum-jogeshwari-east', 'Jogeshwari East', 'Line 7', 72.85516, 19.14295), -- N10576622731
  ('mum-mogra', 'Mogra', 'Line 7', 72.85542, 19.12845), -- N10576622733
  ('mum-gundavali', 'Gundavali', 'Line 7', 72.85513, 19.11452) -- N10576622691
) v(slug, name, line, lng, lat)
where c.slug = 'mumbai'
on conflict (slug) do nothing;

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, v.slug, v.name, v.line, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), true
from private.cities c cross join (values
  -- Blue Line
  ('chn-wimco-nagar', 'Wimco Nagar', 'Blue Line', 80.30734, 13.17929), -- N8430636713
  ('chn-thiruvottriyur', 'Thiruvottriyur', 'Blue Line', 80.30527, 13.17180), -- N8430636714
  ('chn-thiruvottiyur-theradi', 'Thiruvottiyur Theradi', 'Blue Line', 80.30245, 13.16022), -- N9580013601
  ('chn-kaladipet', 'Kaladipet', 'Blue Line', 80.29939, 13.15067), -- N8430636715
  ('chn-toll-gate', 'Toll Gate', 'Blue Line', 80.29633, 13.14313), -- N8430636716
  ('chn-new-washermanpet', 'New Washermanpet', 'Blue Line', 80.29300, 13.13452), -- N8430636817
  ('chn-tondiarpet', 'Tondiarpet', 'Blue Line', 80.28886, 13.12453), -- N8430632416
  ('chn-sir-theagaraya-college', 'Sir Theagaraya College', 'Blue Line', 80.28474, 13.11575), -- N8430632406
  ('chn-washermanpet', 'Washermanpet', 'Blue Line', 80.28095, 13.10785), -- N5337658099
  ('chn-mannadi', 'Mannadi', 'Blue Line', 80.28613, 13.09545), -- N5337658088
  ('chn-high-court', 'High Court', 'Blue Line', 80.28498, 13.08727), -- N5337658083
  ('chn-government-estate', 'Government Estate', 'Blue Line', 80.27304, 13.06963), -- N5337407354
  ('chn-lic', 'LIC', 'Blue Line', 80.26585, 13.06437), -- N5337407350
  ('chn-thousand-lights', 'Thousand Lights', 'Blue Line', 80.25878, 13.05852), -- N5337407346
  ('chn-ag-dms', 'AG-DMS', 'Blue Line', 80.24828, 13.04589), -- N6285857249
  ('chn-teynampet', 'Teynampet', 'Blue Line', 80.24642, 13.03680), -- N6285857242
  ('chn-nandanam', 'Nandanam', 'Blue Line', 80.24120, 13.03171), -- N6285857243
  ('chn-saidapet', 'Saidapet', 'Blue Line', 80.22812, 13.02400), -- N6285857244
  ('chn-little-mount', 'Little Mount', 'Blue Line', 80.22417, 13.01466), -- N6285857246
  ('chn-guindy', 'Guindy', 'Blue Line', 80.21308, 13.00927), -- N6285857248
  ('chn-ota-nanganallur-road', 'OTA - Nanganallur Road', 'Blue Line', 80.19401, 12.99988), -- N6285857237
  ('chn-meenambakkam', 'Meenambakkam', 'Blue Line', 80.17648, 12.98767), -- N6285857239
  ('chn-chennai-airport', 'Chennai Airport', 'Blue Line', 80.16420, 12.98081), -- N6285857241
  -- Blue & Green Line
  ('chn-chennai-central', 'Chennai Central', 'Blue & Green Line', 80.27392, 13.08173), -- N6285857253
  ('chn-alandur', 'Alandur', 'Blue & Green Line', 80.20145, 13.00426), -- N5308690568
  -- Green Line
  ('chn-egmore', 'Egmore', 'Green Line', 80.26305, 13.08028), -- N5329907499
  ('chn-nehru-park', 'Nehru Park', 'Green Line', 80.25047, 13.07878), -- N5329907490
  ('chn-kilpauk', 'Kilpauk', 'Green Line', 80.24262, 13.07764), -- N5329907487
  ('chn-pachaiyappas-college', 'Pachaiyappas College', 'Green Line', 80.23285, 13.07555), -- N5329907482
  ('chn-shenoy-nagar', 'Shenoy Nagar', 'Green Line', 80.22512, 13.07992), -- N5328279366
  ('chn-anna-nagar-east', 'Anna Nagar East', 'Green Line', 80.22037, 13.08463), -- N1207424028
  ('chn-anna-nagar-tower', 'Anna Nagar Tower', 'Green Line', 80.20889, 13.08497), -- N9592492229
  ('chn-thirumangalam', 'Thirumangalam', 'Green Line', 80.20159, 13.08524), -- N9592492227
  ('chn-koyambedu', 'Koyambedu', 'Green Line', 80.19484, 13.07345), -- N5321248896
  ('chn-cmbt', 'CMBT', 'Green Line', 80.20398, 13.06852), -- N5321248890
  ('chn-arumbakkam', 'Arumbakkam', 'Green Line', 80.21166, 13.06167), -- N5319972799
  ('chn-vadapalani', 'Vadapalani', 'Green Line', 80.21209, 13.05093), -- N9592492222
  ('chn-ashok-nagar', 'Ashok Nagar', 'Green Line', 80.21111, 13.03548), -- N5319972796
  ('chn-ekkattuthangal', 'Ekkattuthangal', 'Green Line', 80.20542, 13.01692), -- N5319207378
  ('chn-st-thomas-mount', 'St Thomas Mount', 'Green Line', 80.19837, 12.99504) -- N5319202812
) v(slug, name, line, lng, lat)
where c.slug = 'chennai'
on conflict (slug) do nothing;

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, v.slug, v.name, v.line, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), true
from private.cities c cross join (values
  -- Yellow Line
  ('ncr-jahangirpuri', 'Jahangirpuri', 'Yellow Line', 77.16266, 28.72597), -- N6547772110
  ('ncr-model-town', 'Model Town', 'Yellow Line', 77.19399, 28.70271), -- N7018301880
  ('ncr-vishwavidyalaya', 'Vishwavidyalaya', 'Yellow Line', 77.21475, 28.69508), -- N7018316588
  ('ncr-civil-lines', 'Civil Lines', 'Yellow Line', 77.22503, 28.67685), -- N7018316586
  ('ncr-chandni-chowk', 'Chandni Chowk', 'Yellow Line', 77.23034, 28.65842), -- N7018886724
  ('ncr-new-delhi', 'New Delhi', 'Yellow Line', 77.22274, 28.64348), -- N554257841
  ('ncr-green-park', 'Green Park', 'Yellow Line', 77.20679, 28.55801), -- N7018316585
  ('ncr-malviya-nagar', 'Malviya Nagar', 'Yellow Line', 77.20482, 28.52907), -- N7018316591
  ('ncr-saket', 'Saket', 'Yellow Line', 77.20222, 28.52117), -- N6179179025
  ('ncr-qutab-minar', 'Qutab Minar', 'Yellow Line', 77.18645, 28.51295), -- N7018886730
  ('ncr-chhatarpur', 'Chhatarpur', 'Yellow Line', 77.17500, 28.50672), -- N7018316592
  ('ncr-mg-road-gurgaon', 'MG Road Gurgaon', 'Yellow Line', 77.07989, 28.47955), -- N7018301881
  ('ncr-iffco-chowk', 'IFFCO Chowk', 'Yellow Line', 77.07242, 28.47233), -- N7018301882
  ('ncr-millennium-city-centre-gurugram', 'Millennium City Centre Gurugram', 'Yellow Line', 77.07266, 28.45934), -- N7018316590
  -- Blue & Yellow Line
  ('ncr-rajiv-chowk', 'Rajiv Chowk', 'Blue & Yellow Line', 77.21931, 28.63271), -- N6539894851
  -- Yellow & Pink Line
  ('ncr-ina', 'INA', 'Yellow & Pink Line', 77.20930, 28.57418), -- N6453992653
  ('ncr-azadpur', 'Azadpur', 'Yellow & Pink Line', 77.18195, 28.70578), -- N6453992651
  -- Yellow & Magenta Line
  ('ncr-hauz-khas', 'Hauz Khas', 'Yellow & Magenta Line', 77.20671, 28.54426), -- N554257787
  -- Yellow & Violet Line
  ('ncr-central-secretariat', 'Central Secretariat', 'Yellow & Violet Line', 77.21228, 28.61588), -- N5453646586
  -- Red, Yellow & Violet Line
  ('ncr-kashmere-gate', 'Kashmere Gate', 'Red, Yellow & Violet Line', 77.22825, 28.66745), -- N268381477
  -- Yellow & Rapid Metro
  ('ncr-sikanderpur', 'Sikanderpur', 'Yellow & Rapid Metro', 77.09300, 28.48127), -- N535297593
  -- Blue Line
  ('ncr-dwarka-sector-21', 'Dwarka Sector 21', 'Blue Line', 77.05856, 28.55192), -- N6539894862
  ('ncr-dwarka-mor', 'Dwarka Mor', 'Blue Line', 77.03328, 28.61931), -- N6541854253
  ('ncr-uttam-nagar-west', 'Uttam Nagar West', 'Blue Line', 77.05571, 28.62176), -- N6541854251
  ('ncr-janakpuri-east', 'Janakpuri East', 'Blue Line', 77.08676, 28.63302), -- N6548798518
  ('ncr-tagore-garden', 'Tagore Garden', 'Blue Line', 77.11282, 28.64373), -- N6548798521
  ('ncr-patel-nagar', 'Patel Nagar', 'Blue Line', 77.16928, 28.64501), -- N268217229
  ('ncr-karol-bagh', 'Karol Bagh', 'Blue Line', 77.18852, 28.64401), -- N345234441
  ('ncr-rk-ashram-marg', 'RK Ashram Marg', 'Blue Line', 77.20858, 28.63924), -- N6539894850
  ('ncr-laxmi-nagar', 'Laxmi Nagar', 'Blue Line', 77.27752, 28.63060), -- N9415047898
  ('ncr-preet-vihar', 'Preet Vihar', 'Blue Line', 77.29528, 28.64142), -- N9415047899
  ('ncr-vaishali', 'Vaishali', 'Blue Line', 77.33957, 28.64967), -- N10314380322
  ('ncr-akshardham', 'Akshardham', 'Blue Line', 77.27942, 28.61793), -- W504034446
  ('ncr-mayur-vihar-extension', 'Mayur Vihar Extension', 'Blue Line', 77.29462, 28.59419), -- W696181173
  ('ncr-noida-sector-15', 'Noida Sector 15', 'Blue Line', 77.31161, 28.58488), -- N6537285488
  ('ncr-noida-sector-18', 'Noida Sector 18', 'Blue Line', 77.32608, 28.57076), -- N6537285486
  ('ncr-noida-city-centre', 'Noida City Centre', 'Blue Line', 77.35616, 28.57473), -- N6537260850
  ('ncr-noida-sector-52', 'Noida Sector 52', 'Blue Line', 77.37302, 28.58687), -- N6539894866
  ('ncr-noida-sector-62', 'Noida Sector 62', 'Blue Line', 77.37359, 28.61699), -- N6539894863
  ('ncr-electronic-city', 'Electronic City', 'Blue Line', 77.37500, 28.62826), -- N6539894868
  -- Blue & Pink Line
  ('ncr-mayur-vihar-phase-1', 'Mayur Vihar Phase 1', 'Blue & Pink Line', 77.29093, 28.60364), -- N6196100478
  -- Blue & Green Line
  ('ncr-kirti-nagar', 'Kirti Nagar', 'Blue & Green Line', 77.15134, 28.65456), -- N6547772098
  -- Blue & Magenta Line
  ('ncr-janakpuri-west', 'Janakpuri West', 'Blue & Magenta Line', 77.07795, 28.62895), -- N2832938329
  ('ncr-botanical-garden', 'Botanical Garden', 'Blue & Magenta Line', 77.33411, 28.56396), -- W1182820256
  -- Blue & Pink Line
  ('ncr-rajouri-garden', 'Rajouri Garden', 'Blue & Pink Line', 77.12426, 28.65119), -- N6453992648
  -- Magenta Line
  ('ncr-munirka', 'Munirka', 'Magenta Line', 77.17506, 28.55690), -- N2832938185
  ('ncr-iit-delhi', 'IIT Delhi', 'Magenta Line', 77.19455, 28.54701), -- N6485904396
  ('ncr-greater-kailash', 'Greater Kailash', 'Magenta Line', 77.23849, 28.54191), -- N2833058716
  ('ncr-okhla-nsic', 'Okhla NSIC', 'Magenta Line', 77.26488, 28.55449), -- W659283553
  -- Magenta & Violet Line
  ('ncr-kalkaji-mandir', 'Kalkaji Mandir', 'Magenta & Violet Line', 77.25909, 28.54948), -- N927873510
  -- Pink Line
  ('ncr-south-extension', 'South Extension', 'Pink Line', 77.22057, 28.56857), -- N6453544489
  -- Pink & Violet Line
  ('ncr-lajpat-nagar', 'Lajpat Nagar', 'Pink & Violet Line', 77.23851, 28.56958), -- N6453544488
  -- Violet Line
  ('ncr-nehru-place', 'Nehru Place', 'Violet Line', 77.25174, 28.55142), -- N7267374894
  ('ncr-sarita-vihar', 'Sarita Vihar', 'Violet Line', 77.28835, 28.52864), -- W698298769
  ('ncr-badarpur-border', 'Badarpur Border', 'Violet Line', 77.30302, 28.49317), -- N562722447
  ('ncr-neelam-chowk-ajronda', 'Neelam Chowk Ajronda', 'Violet Line', 77.31236, 28.39766), -- W1038912569
  -- Red Line
  ('ncr-shahdara', 'Shahdara', 'Red Line', 77.28989, 28.67343), -- N663758998
  ('ncr-shaheed-sthal-new-bus-adda', 'Shaheed Sthal New Bus Adda', 'Red Line', 77.41624, 28.67027), -- W1234027259
  -- Pink & Red Line
  ('ncr-welcome', 'Welcome', 'Pink & Red Line', 77.27785, 28.67179), -- N663758748
  -- Green Line
  ('ncr-punjabi-bagh', 'Punjabi Bagh', 'Green Line', 77.14612, 28.67300), -- N6465991436
  -- Rapid Metro
  ('ncr-cyber-city', 'Cyber City', 'Rapid Metro', 77.08926, 28.49807), -- N13289640468
  ('ncr-sector-42-43-gurgaon', 'Sector 42-43 Gurgaon', 'Rapid Metro', 77.09695, 28.45743), -- N3181132346
  ('ncr-sector-55-56-gurgaon', 'Sector 55-56 Gurgaon', 'Rapid Metro', 77.10513, 28.42336), -- N3953773598
  -- Aqua Line
  ('ncr-noida-sector-51', 'Noida Sector 51', 'Aqua Line', 77.37526, 28.58572), -- N4950923222
  ('ncr-noida-sector-76', 'Noida Sector 76', 'Aqua Line', 77.37966, 28.56533), -- N4950923223
  ('ncr-noida-sector-137', 'Noida Sector 137', 'Aqua Line', 77.40361, 28.51077), -- N4267913913
  ('ncr-noida-sector-142', 'Noida Sector 142', 'Aqua Line', 77.41277, 28.49905), -- W1008841199
  ('ncr-knowledge-park-ii', 'Knowledge Park II', 'Aqua Line', 77.50025, 28.45700), -- W696190204
  ('ncr-pari-chowk', 'Pari Chowk', 'Aqua Line', 77.50814, 28.46316) -- W696191675
) v(slug, name, line, lng, lat)
where c.slug = 'delhi_ncr'
on conflict (slug) do nothing;
