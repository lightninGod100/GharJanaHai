-- Seed Bengaluru for operator imports while public catalog access is disabled.
-- Coordinates: OpenStreetMap contributors (ODbL), longitude first. Extract 2026-12-22.
insert into private.cities (id, slug, name, public_enabled, bounds)
values ('40000000-0000-4000-8000-000000000002', 'bengaluru', 'Bengaluru', false,
  extensions.st_makeenvelope(77.40, 12.75, 77.85, 13.20, 4326))
on conflict (slug) do nothing;

insert into private.localities (city_id, name, aliases, representative_point)
select c.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities c cross join (values
  -- East
  ('Whitefield', array['White Field', 'Whitefield Main Road', 'Hagadur', 'Immadihalli', 'Nallurhalli', 'Nallurahalli', 'Nallur Halli']::text[], 77.74974, 12.96964), -- N377219489
  ('Kadugodi', array['Hope Farm', 'Hopefarm', 'Channasandra', 'Seegehalli']::text[], 77.76097, 12.99858), -- N1459473105
  ('Brookefield', array['Brookfield', 'Brooke Field', 'AECS Layout', 'AECS', 'Chinnapanahalli']::text[], 77.71794, 12.96521), -- N378717492
  ('Kundalahalli', array['Kundanahalli', 'Kundalahalli Gate', 'Kundalahalli Colony']::text[], 77.71878, 12.96844), -- N1589513001
  ('Hoodi', array['Hoody', 'Hoodi Circle']::text[], 77.71620, 12.99190), -- N1457440304
  ('Mahadevapura', array['Mahadevpura', 'Mahadevapuram', 'Garudacharpalya']::text[], 77.68973, 12.99124), -- N574853138
  ('Doddanekundi', array['Doddanekkundi', 'Dodda Nekkundi', 'Doddenakundi']::text[], 77.69648, 12.97132), -- N442075234
  ('Marathahalli', array['Marathalli', 'Marathahalli Bridge', 'Marthahalli']::text[], 77.69842, 12.95526), -- N442068273
  ('Thubarahalli', array['Tubarahalli', 'Thubrahalli', 'Tuburhalli', 'Munnekollal', 'Munnekolala', 'Munnekolal', 'Munekolala']::text[], 77.72132, 12.95479), -- N1459472864
  ('Panathur', array['Panattur', 'Panathur Main Road']::text[], 77.70475, 12.93515), -- N1615767014
  ('Kadubeesanahalli', array['Kadubisanahalli', 'Kadabeesanahalli', 'Kaadubeesanahalli', 'Munnireddy Layout']::text[], 77.69582, 12.93925), -- W1588041376 (Panathur Main Rd, Kaadubeesanahalli)
  ('Bellandur', array['Bellanduru', 'Belandur', 'Green Glen Layout', 'Yemalur', 'Yemaluru', 'Yamalur']::text[], 77.67704, 12.92921), -- N456016705
  ('Varthur', array['Varthuru', 'Varthur Road']::text[], 77.74699, 12.94065), -- N833667967
  ('Gunjur', array['Gunjuru', 'Gunjur Palya']::text[], 77.73610, 12.92098), -- N833667755
  ('KR Puram', array['K R Puram', 'Krishnarajapuram', 'Krishnarajapura', 'KR Pura']::text[], 77.69594, 13.00752), -- N442134548
  ('TC Palya', array['T C Palya', 'TC Palaya']::text[], 77.70573, 13.02262), -- N12047214010
  ('Ramamurthy Nagar', array['Ramamurthynagar', 'Rammurthy Nagar']::text[], 77.67778, 13.01202), -- N442438417
  ('Budigere Cross', array['Budigere', 'Budigere Road']::text[], 77.75046, 13.04650), -- N10723877829 (junction)
  ('CV Raman Nagar', array['C V Raman Nagar', 'CV Ramannagar', 'Bagmane Tech Park', 'Kaggadasapura', 'Kaggadaspura', 'Kagadasapura']::text[], 77.66498, 12.98565), -- N628634429
  ('Murugeshpalya', array['Murugeshpalaya', 'Murgesh Pallya', 'Old Airport Road', 'HAL Old Airport Road']::text[], 77.65757, 12.95613), -- N513660180
  -- Sarjapur
  ('Sarjapur Road', array['Sarjapura Road', 'Doddakannalli', 'Kaikondrahalli']::text[], 77.69488, 12.90824), -- corridor pin: N1872804083 Doddakannalli
  ('Haralur', array['Harlur', 'Haralur Road', 'Harlur Road', 'Haraluru']::text[], 77.66544, 12.90449), -- N10220948588
  ('Kasavanahalli', array['Kasavanhalli', 'Kasavanahalli Road']::text[], 77.67451, 12.89777), -- N13316652691
  ('Carmelaram', array['Carmelram']::text[], 77.70651, 12.91120), -- N1457470082
  ('Kodathi', array['Kodati', 'Kodathi Gate']::text[], 77.71334, 12.89051), -- R17421302
  ('Mullur', array['Mulluru']::text[], 77.72513, 12.90487), -- N833667753
  ('Dommasandra', array['Dommasandra Circle']::text[], 77.75348, 12.87771), -- N1613170636
  ('Sarjapur', array['Sarjapura', 'Sompura Gate', 'Sarjapur Town']::text[], 77.78614, 12.86009), -- N245612139
  -- South
  ('HSR Layout', array['HSR', 'H S R Layout', 'HSR Lay Out', 'Hsrlayout']::text[], 77.63886, 12.91162), -- N456016994
  ('Koramangala', array['Kormangala', 'Koramangla', 'Adugodi', 'Audugodi']::text[], 77.62408, 12.93574), -- N429918282
  ('BTM Layout', array['BTM', 'B T M Layout', 'BTM 1st Stage', 'BTM 2nd Stage']::text[], 77.61028, 12.91400), -- N447032046
  ('SG Palya', array['S G Palya', 'Suddagunte Palya', 'Tavarekere', 'Thavarekere']::text[], 77.60054, 12.92950), -- N9906325542 (metro)
  ('Madiwala', array['Madivala', 'Maruthi Nagar Madiwala']::text[], 77.61763, 12.92381), -- N429918281
  ('Ejipura', array['Ejipura Main Road', 'Viveknagar', 'Vivek Nagar']::text[], 77.62748, 12.94524), -- N429921855
  ('Bommanahalli', array['Bommanhalli', 'Bommanahalli Circle', 'Hongasandra', 'Hongsandra', 'Devarachikkanahalli']::text[], 77.62390, 12.90895), -- N447032045
  ('Begur', array['Beguru', 'Begur Road']::text[], 77.62273, 12.87475), -- N3336377110
  ('Kudlu Gate', array['Kudlugate', 'Garvebhavi Palya', 'Kudlu', 'Kudlu Village', 'Kudlu Main Road', 'Singasandra', 'Singsandra', 'Hosa Road']::text[], 77.63922, 12.88993), -- N5760198187 (metro)
  ('Rayasandra', array['Rayasandra Main Road', 'Naganathapura']::text[], 77.68211, 12.87657), -- R17455750
  ('Electronic City', array['Electronics City', 'Electronic City Phase 1', 'Electronic City Phase 2', 'E City', 'Ecity']::text[], 77.66497, 12.84968), -- N459501900 (Phase 1)
  ('Bommasandra', array['Bomasandra', 'Hebbagodi']::text[], 77.69161, 12.81624), -- N1192792025
  ('Chandapura', array['Chandapur', 'Chandapura Anekal Road']::text[], 77.70628, 12.80044), -- N2244866500
  ('Bannerghatta Road', array['Bannerghatta', 'Bannerghatta Main Road', 'BG Road', 'Bilekahalli']::text[], 77.59959, 12.89572), -- corridor pin: IIMB metro N9906325550
  ('Arekere', array['Arakere', 'Arekere Mico Layout']::text[], 77.59605, 12.88721), -- N6566428931
  ('Hulimavu', array['Hulimavu Gate']::text[], 77.60280, 12.87735), -- N4076243857
  ('Gottigere', array['Kalena Agrahara']::text[], 77.58772, 12.85653), -- N5005237328
  ('JP Nagar', array['J P Nagar', 'Jaya Prakash Nagar', 'Jayaprakash Nagar']::text[], 77.58661, 12.90969), -- N429853335
  ('Jayanagar', array['Jaya Nagar', 'Jayanagar Block']::text[], 77.58242, 12.92927), -- N429853334
  ('Basavanagudi', array['Basavangudi', 'Basavanagudi Gandhi Bazaar']::text[], 77.57550, 12.94173), -- N429937956
  ('Banashankari', array['Banashankri', 'BSK', 'Banashankari Stage']::text[], 77.55662, 12.92782), -- N12816045429
  ('Kumaraswamy Layout', array['Kumarswamy Layout', 'KS Layout']::text[], 77.55950, 12.90677), -- N447033411
  ('Uttarahalli', array['Uttarhalli']::text[], 77.54554, 12.90557), -- N573534505
  ('Konanakunte', array['Konankunte', 'Konanakunte Cross', 'Kothnur']::text[], 77.56975, 12.87929), -- N7236242195
  -- Central
  ('Indiranagar', array['Indira Nagar', 'Indranagar', 'New Thippasandra', 'Thippasandra', 'Jeevan Bhima Nagar', 'JB Nagar']::text[], 77.64047, 12.97329), -- N448991617
  ('Domlur', array['Domlur Layout', 'Domluru']::text[], 77.63820, 12.96247), -- N347261886
  ('Ulsoor', array['Halasuru', 'Ulsur']::text[], 77.62467, 12.97788), -- N1453825863
  ('MG Road', array['Mahatma Gandhi Road', 'M G Road', 'Brigade Road', 'Ashok Nagar']::text[], 77.60679, 12.97553), -- N6400857554 (metro)
  ('Shanti Nagar', array['Shanthinagar', 'Shanthi Nagar', 'Richmond Town', 'Wilson Garden']::text[], 77.59243, 12.95554), -- N428464054
  ('Frazer Town', array['Fraser Town', 'Benson Town', 'Cooke Town', 'Cox Town']::text[], 77.61367, 12.99759), -- N430051517
  ('Vasanth Nagar', array['Vasanthnagar', 'Vasant Nagar']::text[], 77.59146, 12.99217), -- N461755226
  -- North
  ('Banaswadi', array['Banasawadi', 'Banaswadi Main Road']::text[], 77.65185, 13.01416), -- N443807287
  ('Kammanahalli', array['Kamanahalli', 'Kammanhalli', 'Lingarajapuram']::text[], 77.63820, 13.01485), -- N6330202097
  ('Kalyan Nagar', array['Kalyannagar', 'HRBR Layout', 'HRBR', 'HBR Layout', 'HBR', 'H B R Layout']::text[], 77.64034, 13.02214), -- N567772575
  ('Horamavu', array['Horamavu Main Road', 'Horamavu Agara']::text[], 77.66015, 13.02733), -- N2474931873
  ('Hennur', array['Hennur Road', 'Hennur Main Road', 'Hennur Cross']::text[], 77.64136, 13.03708), -- N12468364695
  ('Kothanur', array['Kothanoor', 'Kothanur Main Road']::text[], 77.64939, 13.06136), -- N411430090
  ('Thanisandra', array['Thannisandra', 'Thanisandra Main Road', 'Hegde Nagar']::text[], 77.63393, 13.05471), -- N2632734413
  ('Nagawara', array['Nagavara', 'Manyata Tech Park', 'Manyata']::text[], 77.62486, 13.04228), -- N1578382524 (Nagawara junction)
  ('Hebbal', array['Hebbala', 'Hebbal Kempapura', 'Kempapura']::text[], 77.59190, 13.03822), -- N529277252
  ('RT Nagar', array['R T Nagar', 'Rabindranath Tagore Nagar']::text[], 77.59571, 13.02272), -- N430043651
  ('Sanjay Nagar', array['Sanjaynagar', 'Sanjay Nagara', 'RMV 2nd Stage']::text[], 77.57797, 13.03650), -- N529291178
  ('Sahakara Nagar', array['Sahakar Nagar', 'Sahakarnagar', 'Sahakara Nagara', 'Kodigehalli']::text[], 77.58588, 13.06291), -- N533558712
  ('Jakkur', array['Jakkuru', 'Jakkur Layout']::text[], 77.60689, 13.07847), -- N533588736
  ('Yelahanka', array['Yelhanka', 'Yelahanka New Town']::text[], 77.59635, 13.10070), -- N430143744
  ('Vidyaranyapura', array['Vidyaranyapuram']::text[], 77.55773, 13.07664), -- N308715244
  ('Bagalur', array['Bagaluru', 'Baglur', 'Bagalur Main Road']::text[], 77.66871, 13.13319), -- N549691202
  -- West
  ('Malleshwaram', array['Malleswaram', 'Malleshwara', 'Malleshvaram', 'Sadashivanagar', 'Sadashiva Nagar']::text[], 77.57033, 13.00274), -- N427595936
  ('Yeshwanthpur', array['Yeshwantpur', 'Yeswanthpur', 'Yeshwanthpura', 'Mathikere', 'Mattikere']::text[], 77.55308, 13.02218), -- N445363393
  ('Rajajinagar', array['Rajaji Nagar', 'Basaveshwaranagar', 'Basaveshwara Nagar', 'Basaveshwar Nagar']::text[], 77.55488, 12.98823), -- N429857523
  ('Vijayanagar', array['Vijaya Nagar', 'Vijayanagara']::text[], 77.53541, 12.96640), -- N429857524
  ('Nagarbhavi', array['Nagarabhavi', 'Nagarbavi']::text[], 77.51308, 12.96642), -- N1285911548
  ('Rajarajeshwari Nagar', array['RR Nagar', 'R R Nagar', 'Raja Rajeshwari Nagar']::text[], 77.51552, 12.92744), -- N447063719
  ('Kengeri', array['Kengeri Satellite Town']::text[], 77.48429, 12.92297), -- N458104498
  ('Jalahalli', array['Jalahalli East', 'Jalahalli West']::text[], 77.54838, 13.04645), -- N433748247
  ('Peenya', array['Peenya Industrial Area']::text[], 77.52733, 13.03294) -- N3305850521
) v(name, aliases, lng, lat)
where c.slug = 'bengaluru'
on conflict (city_id, name) do nothing;

insert into private.hubs (city_id, slug, name, point, sort_order)
select c.id, v.slug, v.name, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), v.ordinal
from private.cities c cross join (values
  ('manyata-tech-park', 'Manyata Tech Park', 77.62071, 13.04836, 1), -- W34121900
  ('itpl-whitefield', 'ITPL / Whitefield', 77.73653, 12.98466, 2), -- W1190136202
  ('ecospace-bellandur', 'Ecospace / Bellandur ORR', 77.68052, 12.92414, 3), -- W361528993
  ('prestige-tech-park', 'Prestige Tech Park / Kadubeesanahalli', 77.69284, 12.94226, 4), -- W233001388
  ('bagmane-tech-park', 'Bagmane Tech Park / CV Raman Nagar', 77.66127, 12.97878, 5), -- W323047914
  ('electronic-city', 'Electronic City (Infosys, Phase 1)', 77.66592, 12.84889, 6), -- W364872809
  ('embassy-golflinks', 'Embassy GolfLinks (EGL)', 77.64353, 12.94978, 7), -- W28453683
  ('koramangala', 'Koramangala', 77.62408, 12.93574, 8), -- N429918282
  ('mg-road-cbd', 'MG Road / CBD', 77.60679, 12.97553, 9), -- N6400857554
  ('hebbal-kirloskar', 'Hebbal / Kirloskar Business Park', 77.59491, 13.05165, 10) -- W265565391
) v(slug, name, lng, lat, ordinal)
where c.slug = 'bengaluru'
on conflict (slug) do nothing;

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, v.slug, v.name, v.line, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), true
from private.cities c cross join (values
  ('blr-whitefield-kadugodi', 'Whitefield (Kadugodi)', 'Purple Line', 77.75795, 12.99574), -- N5760197744
  ('blr-hopefarm-channasandra', 'Hopefarm Channasandra', 'Purple Line', 77.75388, 12.98730), -- N5760197745
  ('blr-kadugodi-tree-park', 'Kadugodi Tree Park', 'Purple Line', 77.74701, 12.98565), -- N11941186870
  ('blr-pattandur-agrahara', 'Pattandur Agrahara', 'Purple Line', 77.73777, 12.98764), -- N5760197749
  ('blr-sri-sathya-sai-hospital', 'Sri Sathya Sai Hospital', 'Purple Line', 77.72754, 12.98119), -- N5760197751
  ('blr-nallurhalli', 'Nallurhalli', 'Purple Line', 77.72488, 12.97664), -- N5760197754
  ('blr-kundalahalli', 'Kundalahalli', 'Purple Line', 77.71556, 12.97759), -- N5760197755
  ('blr-seetharamapalya', 'Seetharamapalya', 'Purple Line', 77.70879, 12.98086), -- N5760197757
  ('blr-hoodi', 'Hoodi', 'Purple Line', 77.71133, 12.98880), -- N5760197761
  ('blr-garudacharpalya', 'Garudacharpalya', 'Purple Line', 77.70368, 12.99345), -- N5760197762
  ('blr-singayyanapalya', 'Singayyanapalya', 'Purple Line', 77.69272, 12.99654), -- N5760197764
  ('blr-krishnarajapura', 'Krishnarajapura', 'Purple Line', 77.67767, 12.99990), -- N5760197765
  ('blr-benniganahalli', 'Benniganahalli', 'Purple Line', 77.66846, 12.99652), -- N5760197766
  ('blr-baiyappanahalli', 'Baiyappanahalli', 'Purple Line', 77.65236, 12.99076), -- N6400857549
  ('blr-swami-vivekananda-road', 'Swami Vivekananda Road', 'Purple Line', 77.64490, 12.98593), -- N6400857550
  ('blr-indiranagar', 'Indiranagar', 'Purple Line', 77.63866, 12.97833), -- N6400857551
  ('blr-halasuru', 'Halasuru', 'Purple Line', 77.62669, 12.97650), -- N6400857552
  ('blr-trinity', 'Trinity', 'Purple Line', 77.61702, 12.97302), -- N6400857553
  ('blr-mahatma-gandhi-road', 'Mahatma Gandhi Road', 'Purple Line', 77.60679, 12.97553), -- N6400857554
  ('blr-cubbon-park', 'Cubbon Park', 'Purple Line', 77.59758, 12.98096), -- N6400857555
  ('blr-dr-b-r-ambedkar-station-vidhana-soudha', 'Dr. B. R. Ambedkar Station, Vidhana Soudha', 'Purple Line', 77.59164, 12.97874), -- N6400857556
  ('blr-sir-m-visvesvaraya-station-central-college', 'Sir M. Visvesvaraya Station, Central College', 'Purple Line', 77.58422, 12.97452), -- N6400857557
  ('blr-nadaprabhu-kempegowda-station-majestic', 'Nadaprabhu Kempegowda Station, Majestic', 'Purple & Green Line', 77.57288, 12.97571), -- N6400857558
  ('blr-krantivira-sangolli-rayanna-railway-station', 'Krantivira Sangolli Rayanna Railway Station', 'Purple Line', 77.56538, 12.97588), -- N6400857559
  ('blr-magadi-road', 'Magadi Road', 'Purple Line', 77.55535, 12.97563), -- N6400857560
  ('blr-hosahalli', 'Hosahalli', 'Purple Line', 77.54562, 12.97429), -- N6400857561
  ('blr-vijayanagar', 'Vijayanagar', 'Purple Line', 77.53740, 12.97096), -- N6400857562
  ('blr-attiguppe', 'Attiguppe', 'Purple Line', 77.53358, 12.96189), -- N6400857563
  ('blr-deepanjali-nagar', 'Deepanjali Nagar', 'Purple Line', 77.53701, 12.95206), -- N6400857564
  ('blr-mysuru-road', 'Mysuru Road', 'Purple Line', 77.53016, 12.94672), -- N6400857565
  ('blr-pantharapalya-nayandahalli', 'Pantharapalya - Nayandahalli', 'Purple Line', 77.52512, 12.94167), -- N9050797592
  ('blr-rajarajeshwari-nagar', 'Rajarajeshwari Nagar', 'Purple Line', 77.51968, 12.93660), -- N9051410519
  ('blr-jnanabharathi', 'Jnanabharathi', 'Purple Line', 77.51218, 12.93542), -- N9049846515
  ('blr-pattanagere', 'Pattanagere', 'Purple Line', 77.49828, 12.92430), -- N9051417969
  ('blr-kengeri-bus-terminal', 'Kengeri Bus Terminal', 'Purple Line', 77.48777, 12.91479), -- N9051395755
  ('blr-kengeri', 'Kengeri', 'Purple Line', 77.47658, 12.90791), -- N9051405243
  ('blr-challaghatta', 'Challaghatta', 'Purple Line', 77.46129, 12.89735), -- N9919570131
  ('blr-madavara', 'Madavara', 'Green Line', 77.47281, 13.05742), -- N1576973953
  ('blr-chikkabidarakallu', 'Chikkabidarakallu', 'Green Line', 77.48792, 13.05236), -- N1576973954
  ('blr-manjunathanagara', 'Manjunathanagara', 'Green Line', 77.49445, 13.05009), -- N1576973980
  ('blr-nagasandra', 'Nagasandra', 'Green Line', 77.50014, 13.04795), -- N11941173068
  ('blr-dasarahalli', 'Dasarahalli', 'Green Line', 77.51255, 13.04326), -- N5960788724
  ('blr-jalahalli', 'Jalahalli', 'Green Line', 77.51974, 13.03941), -- N5960788725
  ('blr-peenya-industry', 'Peenya Industry', 'Green Line', 77.52549, 13.03632), -- N6410706696
  ('blr-peenya', 'Peenya', 'Green Line', 77.53320, 13.03302), -- N6410706695
  ('blr-goraguntepalya', 'Goraguntepalya', 'Green Line', 77.54044, 13.02861), -- N5760198626
  ('blr-yeshwanthpur', 'Yeshwanthpur', 'Green Line', 77.54988, 13.02327), -- N11941186869
  ('blr-sandal-soap-factory', 'Sandal Soap Factory', 'Green Line', 77.55398, 13.01465), -- N6410706692
  ('blr-mahalakshmi', 'Mahalakshmi', 'Green Line', 77.54881, 13.00805), -- N6410706691
  ('blr-rajajinagar', 'Rajajinagar', 'Green Line', 77.54966, 13.00052), -- N6410706690
  ('blr-mahakavi-kuvempu-road', 'Mahakavi Kuvempu Road', 'Green Line', 77.55690, 12.99853), -- N6410706689
  ('blr-srirampura', 'Srirampura', 'Green Line', 77.56320, 12.99653), -- N5960788726
  ('blr-mantri-square-sampige-road', 'Mantri Square Sampige Road', 'Green Line', 77.57073, 12.99046), -- N6410706688
  ('blr-chickpete', 'Chickpete', 'Green Line', 77.57456, 12.96690), -- N6432710301
  ('blr-krishna-rajendra-market', 'Krishna Rajendra Market', 'Green Line', 77.57466, 12.96088), -- N6432710300
  ('blr-national-college', 'National College', 'Green Line', 77.57369, 12.95053), -- N6432710299
  ('blr-lalbagh', 'Lalbagh', 'Green Line', 77.58002, 12.94653), -- N6432710298
  ('blr-south-end-circle', 'South End Circle', 'Green Line', 77.58006, 12.93826), -- N6432710297
  ('blr-jayanagar', 'Jayanagar', 'Green Line', 77.58014, 12.92951), -- N6432710296
  ('blr-rashtreeya-vidyalaya-road', 'Rashtreeya Vidyalaya Road', 'Green & Yellow Line', 77.58020, 12.92158), -- N6432710295
  ('blr-banashankari', 'Banashankari', 'Green Line', 77.57360, 12.91522), -- N6432710294
  ('blr-jaya-prakash-nagar', 'Jaya Prakash Nagar', 'Green Line', 77.57313, 12.90747), -- N6432710293
  ('blr-yelachenahalli', 'Yelachenahalli', 'Green Line', 77.57012, 12.89605), -- N6432710292
  ('blr-konanakunte-cross', 'Konanakunte Cross', 'Green Line', 77.56267, 12.88897), -- N9919651777
  ('blr-doddakallasandra', 'Doddakallasandra', 'Green Line', 77.55275, 12.88464), -- N9919651776
  ('blr-vajarahalli', 'Vajarahalli', 'Green Line', 77.54474, 12.87744), -- N9919651775
  ('blr-thalaghattapura', 'Thalaghattapura', 'Green Line', 77.53840, 12.87141), -- N9919651774
  ('blr-silk-institute', 'Silk Institute', 'Green Line', 77.52995, 12.86173), -- N9919651773
  ('blr-ragigudda', 'Ragigudda', 'Yellow Line', 77.58830, 12.91708), -- N5760198239
  ('blr-jayadeva-hospital', 'Jayadeva Hospital', 'Yellow & Pink Line', 77.59997, 12.91673), -- N3302642058
  ('blr-btm-layout', 'BTM Layout', 'Yellow Line', 77.60812, 12.91659), -- N5760198226
  ('blr-central-silk-board', 'Central Silk Board', 'Yellow Line', 77.62057, 12.91658), -- N5760198212
  ('blr-bommanahalli', 'Bommanahalli', 'Yellow Line', 77.62648, 12.91062), -- N5760198202
  ('blr-hongasandra', 'Hongasandra', 'Yellow Line', 77.63199, 12.90170), -- N5760198198
  ('blr-kudlu-gate', 'Kudlu Gate', 'Yellow Line', 77.63922, 12.88993), -- N5760198187
  ('blr-singasandra', 'Singasandra', 'Yellow Line', 77.64485, 12.88082), -- N5760198182
  ('blr-hosa-road', 'Hosa Road', 'Yellow Line', 77.65245, 12.87075), -- N5760198162
  ('blr-beratena-agrahara', 'Beratena Agrahara', 'Yellow Line', 77.65790, 12.86388), -- N5760198153
  ('blr-electronic-city', 'Electronic City', 'Yellow Line', 77.66352, 12.85651), -- N5760198145
  ('blr-infosys-foundation-konappana-agrahara', 'Infosys Foundation Konappana Agrahara', 'Yellow Line', 77.67119, 12.84644), -- N5760198133
  ('blr-huskur-road', 'Huskur Road', 'Yellow Line', 77.67737, 12.83916), -- N5760198122
  ('blr-biocon-hebbagodi', 'Biocon Hebbagodi', 'Yellow Line', 77.68137, 12.82903), -- N11521199307
  ('blr-delta-electronics-bommasandra', 'Delta Electronics Bommasandra', 'Yellow Line', 77.68835, 12.81939), -- N5760197806
  ('blr-kalena-agrahara', 'Kalena Agrahara', 'Pink Line', 77.59373, 12.87158), -- N9906325548
  ('blr-hulimavu', 'Hulimavu', 'Pink Line', 77.59586, 12.88083), -- N9906325549
  ('blr-bilekahalli-iimb', 'Bilekahalli - IIMB', 'Pink Line', 77.59959, 12.89572), -- N9906325550
  ('blr-n-s-palya-j-p-nagar-4th-phase', 'N.S. Palya - J.P. Nagar 4th Phase', 'Pink Line', 77.60014, 12.90977), -- N10121124397
  ('blr-s-g-palya-suddagunte-palya', 'S.G. Palya (Suddagunte Palya)', 'Pink Line', 77.60054, 12.92950) -- N9906325542
) v(slug, name, line, lng, lat)
where c.slug = 'bengaluru'
on conflict (slug) do nothing;

-- OSRM driving matrix, minimum road distance among the 8 nearest stations. Localities pinned on a station are omitted.
insert into private.locality_metro_routes (locality_id, station_id, road_distance_m, road_seconds, source)
select l.id, m.id, v.road_distance_m, v.road_seconds, 'osrm'
from (values
  ('Whitefield', 'blr-hopefarm-channasandra', 2035, 136),
  ('Kadugodi', 'blr-whitefield-kadugodi', 2482, 199),
  ('Brookefield', 'blr-seetharamapalya', 2207, 149),
  ('Kundalahalli', 'blr-seetharamapalya', 2183, 177),
  ('Hoodi', 'blr-hoodi', 686, 75),
  ('Mahadevapura', 'blr-singayyanapalya', 1392, 126),
  ('Doddanekundi', 'blr-garudacharpalya', 4033, 408),
  ('Marathahalli', 'blr-seetharamapalya', 5743, 368),
  ('Thubarahalli', 'blr-seetharamapalya', 4140, 269),
  ('Panathur', 'blr-seetharamapalya', 7274, 567),
  ('Kadubeesanahalli', 'blr-seetharamapalya', 7034, 508),
  ('Bellandur', 'blr-central-silk-board', 7742, 631),
  ('Varthur', 'blr-hopefarm-channasandra', 5446, 330),
  ('Gunjur', 'blr-hopefarm-channasandra', 8142, 487),
  ('KR Puram', 'blr-krishnarajapura', 3397, 301),
  ('TC Palya', 'blr-hoodi', 5722, 411),
  ('Ramamurthy Nagar', 'blr-benniganahalli', 4064, 315),
  ('Budigere Cross', 'blr-whitefield-kadugodi', 8862, 513),
  ('CV Raman Nagar', 'blr-benniganahalli', 2716, 193),
  ('Murugeshpalya', 'blr-indiranagar', 4796, 437),
  ('Sarjapur Road', 'blr-hosa-road', 9873, 772),
  ('Haralur', 'blr-kudlu-gate', 4464, 544),
  ('Kasavanahalli', 'blr-hosa-road', 5127, 372),
  ('Carmelaram', 'blr-seetharamapalya', 11274, 822),
  ('Kodathi', 'blr-infosys-foundation-konappana-agrahara', 10412, 789),
  ('Mullur', 'blr-infosys-foundation-konappana-agrahara', 12018, 862),
  ('Dommasandra', 'blr-infosys-foundation-konappana-agrahara', 12661, 1070),
  ('Sarjapur', 'blr-infosys-foundation-konappana-agrahara', 15352, 1325),
  ('HSR Layout', 'blr-bommanahalli', 2998, 336),
  ('Koramangala', 'blr-central-silk-board', 3311, 330),
  ('BTM Layout', 'blr-central-silk-board', 1468, 128),
  ('Madiwala', 'blr-central-silk-board', 2216, 205),
  ('Ejipura', 'blr-central-silk-board', 4636, 478),
  ('Bommanahalli', 'blr-bommanahalli', 747, 136),
  ('Begur', 'blr-hulimavu', 3975, 312),
  ('Rayasandra', 'blr-hosa-road', 3773, 336),
  ('Electronic City', 'blr-electronic-city', 938, 113),
  ('Bommasandra', 'blr-delta-electronics-bommasandra', 525, 55),
  ('Chandapura', 'blr-delta-electronics-bommasandra', 2963, 256),
  ('Arekere', 'blr-hulimavu', 885, 62),
  ('Hulimavu', 'blr-hulimavu', 1159, 111),
  ('Gottigere', 'blr-kalena-agrahara', 2285, 147),
  ('JP Nagar', 'blr-n-s-palya-j-p-nagar-4th-phase', 2127, 192),
  ('Jayanagar', 'blr-jayanagar', 583, 48),
  ('Basavanagudi', 'blr-south-end-circle', 736, 71),
  ('Banashankari', 'blr-jayanagar', 3393, 340),
  ('Kumaraswamy Layout', 'blr-jaya-prakash-nagar', 3096, 228),
  ('Uttarahalli', 'blr-vajarahalli', 3597, 312),
  ('Konanakunte', 'blr-konanakunte-cross', 2129, 171),
  ('Indiranagar', 'blr-indiranagar', 1011, 85),
  ('Domlur', 'blr-indiranagar', 2128, 250),
  ('Ulsoor', 'blr-halasuru', 502, 75),
  ('Shanti Nagar', 'blr-lalbagh', 2746, 257),
  ('Frazer Town', 'blr-cubbon-park', 3435, 305),
  ('Vasanth Nagar', 'blr-cubbon-park', 2238, 202),
  ('Banaswadi', 'blr-benniganahalli', 3584, 293),
  ('Kammanahalli', 'blr-swami-vivekananda-road', 4985, 413),
  ('Kalyan Nagar', 'blr-swami-vivekananda-road', 5570, 467),
  ('Horamavu', 'blr-benniganahalli', 4629, 387),
  ('Hennur', 'blr-benniganahalli', 7459, 591),
  ('Kothanur', 'blr-benniganahalli', 10409, 845),
  ('Thanisandra', 'blr-benniganahalli', 9875, 783),
  ('Nagawara', 'blr-benniganahalli', 8608, 687),
  ('Hebbal', 'blr-sandal-soap-factory', 7203, 570),
  ('RT Nagar', 'blr-sandal-soap-factory', 6452, 533),
  ('Sanjay Nagar', 'blr-sandal-soap-factory', 5284, 543),
  ('Sahakara Nagar', 'blr-goraguntepalya', 9023, 782),
  ('Jakkur', 'blr-goraguntepalya', 13245, 1084),
  ('Yelahanka', 'blr-jalahalli', 14102, 1010),
  ('Vidyaranyapura', 'blr-goraguntepalya', 8031, 725),
  ('Bagalur', 'blr-benniganahalli', 19703, 1380),
  ('Malleshwaram', 'blr-srirampura', 1481, 132),
  ('Yeshwanthpur', 'blr-sandal-soap-factory', 1859, 148),
  ('Rajajinagar', 'blr-mahakavi-kuvempu-road', 1686, 158),
  ('Vijayanagar', 'blr-vijayanagar', 562, 49),
  ('Nagarbhavi', 'blr-attiguppe', 3491, 311),
  ('Rajarajeshwari Nagar', 'blr-rajarajeshwari-nagar', 1941, 159),
  ('Kengeri', 'blr-kengeri', 2033, 120),
  ('Jalahalli', 'blr-peenya', 3855, 428),
  ('Peenya', 'blr-peenya', 854, 86)
) v(locality_name, station_slug, road_distance_m, road_seconds)
join private.cities c on c.slug = 'bengaluru'
join private.localities l on l.city_id = c.id and l.name = v.locality_name
join private.metro_stations m on m.city_id = c.id and m.slug = v.station_slug
on conflict (locality_id) do nothing;
