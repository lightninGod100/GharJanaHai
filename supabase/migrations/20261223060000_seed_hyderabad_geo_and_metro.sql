-- Seed Hyderabad for operator imports while public catalog access is disabled.
-- Greater Hyderabad rental search envelope, including the outer employment and airport corridors.
-- Representative pins and metro coordinates use longitude first. OpenStreetMap contributors (ODbL),
-- https://www.openstreetmap.org/copyright. Operational station names follow the Hyderabad Metro map.
-- https://ltmetro.com/metro-network-map/
insert into private.cities (id, slug, name, public_enabled, bounds)
values ('40000000-0000-4000-8000-000000000003', 'hyderabad', 'Hyderabad', false,
  extensions.st_makeenvelope(78.15, 17.20, 78.73, 17.65, 4326))
on conflict (slug) do nothing;

insert into private.localities (city_id, name, aliases, representative_point)
select c.id, v.name, v.aliases, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)
from private.cities c cross join (values
  -- West and northwest
  ('HITEC City', array['Hitech City', 'Hi Tech City', 'Hi-Tech City', 'Cyber Towers', 'Cyber Gateway']::text[], 78.38345, 17.45081), -- N2926946739
  ('Gachibowli', array['Gachi Bowli', 'Gachibouli', 'Gachibowli Circle', 'DLF Gachibowli']::text[], 78.35196, 17.44362), -- N701232038
  ('Kondapur', array['Kondapoor', 'Kondapur Main Road', 'Botanical Garden Road', 'Raghavendra Colony Kondapur']::text[], 78.37306, 17.45879), -- N2237665097
  ('Madhapur', array['Madha Pur', 'Madhapur Main Road', 'Kavuri Hills', 'Vittal Rao Nagar']::text[], 78.39163, 17.44089), -- N349267516
  ('Jubilee Hills', array['Jubilee Hills Check Post', 'Jubilee Hills Road No 36', 'Jubilee Hills Road No 45']::text[], 78.41029, 17.43084), -- N2926946740
  ('Banjara Hills', array['Banjara Hill', 'Banjara Hills Road No 1', 'Banjara Hills Road No 12']::text[], 78.43990, 17.41775), -- N1986351715
  ('Kukatpally', array['Kukatpalli', 'Kukat Pally']::text[], 78.40544, 17.49308), -- N1184187429
  ('KPHB Colony', array['KPHB', 'Kukatpally Housing Board', 'K P H B Colony', 'KPHB Layout', 'KPHB 9th Phase']::text[], 78.39736, 17.49221), -- N1428945589
  ('Miyapur', array['Miyapoor', 'Miya Pur', 'Miyapur X Roads', 'Mayuri Nagar Miyapur']::text[], 78.35676, 17.49816), -- N4711167390
  ('Manikonda', array['Manikonda Jagir', 'Mani Konda', 'Alkapur Township', 'Alkapoor Township']::text[], 78.37666, 17.41464), -- N4462901596
  ('Financial District', array['Nanakramguda', 'Nanak Ram Guda', 'Financial District Gachibowli', 'Wipro Circle']::text[], 78.33798, 17.42178), -- N13369264755
  ('Kokapet', array['Koka Pet', 'Kokapeta', 'Neopolis', 'Kokapet Neopolis', 'Gandipet']::text[], 78.33652, 17.39486), -- N5401127313
  ('Narsingi', array['Narsinghi', 'Narsingi Circle', 'Narsingi Junction']::text[], 78.35989, 17.39152), -- N2935018015
  ('Tellapur', array['Telapur', 'Tellapoor', 'Tellapur Road']::text[], 78.28494, 17.47487), -- N12114475119 railway stop
  ('Tolichowki', array['Toli Chowki', 'Tolichoki', 'Tolichowki X Road']::text[], 78.41181, 17.40029), -- N317758182
  ('Shaikpet', array['Sheikpet', 'Shaik Pet', 'Shaikpet Dargah']::text[], 78.40065, 17.40580), -- N2935018020
  ('Raidurg', array['Raidurgam', 'Rayadurg', 'Rayadurgam', 'Raidurg Village']::text[], 78.39072, 17.41417), -- N2930528729
  ('Mindspace', array['Raheja Mindspace', 'Mind Space', 'Mindspace IT Park']::text[], 78.38228, 17.44021), -- W292816639
  ('Hafeezpet', array['Hafizpet', 'Hafeez Pet', 'Hafizpeta']::text[], 78.36113, 17.48344), -- N2923247799
  ('Chandanagar', array['Chanda Nagar', 'Chandan Nagar Hyderabad', 'Chandanagar Main Road']::text[], 78.32464, 17.49361), -- N2923222381
  ('Lingampally', array['Lingampalli', 'Lingam Pally', 'Lingampalli Railway Station', 'BHEL Colony', 'BHEL MIG Colony', 'BHEL LIG Colony', 'BHEL Township']::text[], 78.31611, 17.48818), -- N2923222390
  ('Bachupally', array['Bachupalli', 'Bachu Pally', 'Bachupally X Road']::text[], 78.36355, 17.54105), -- N2002214372
  ('Nizampet', array['Nizam Pet', 'Nizampeta', 'Nizampet Village']::text[], 78.38172, 17.51540), -- N1428934703
  ('Pragathi Nagar', array['Pragati Nagar', 'Pragathinagar', 'Pragathi Nagar Kukatpally']::text[], 78.39689, 17.52002), -- N1906537006
  ('Kothaguda', array['Kotha Guda', 'Kothaguda Junction', 'Kotthaguda']::text[], 78.36388, 17.45870), -- N2926299111
  ('Serilingampally', array['Serilingampalle', 'Serilingampalli', 'Sri Lingampally']::text[], 78.34710, 17.46160), -- GeoNames 12686379
  ('Patancheru', array['Patancheruvu', 'Patancheru Industrial Area', 'Ramachandrapuram']::text[], 78.26743, 17.52861), -- N571352294
  ('Kollur', array['Kolluru', 'Kollur ORR', 'Kollur Exit 2']::text[], 78.25160, 17.44447), -- N5599980716
  ('Mokila', array['Mokilla', 'Mokila Village', 'Mokila Road']::text[], 78.18810, 17.42632), -- N5401128327
  ('Puppalaguda', array['Puppalguda', 'Puppal Guda', 'Puppalaguda Road']::text[], 78.37568, 17.39591), -- N2935018018
  ('Khajaguda', array['Khaja Guda', 'Khajaguda Main Road', 'Khajaguda Hills']::text[], 78.36561, 17.41722), -- N2930528724
  ('Moti Nagar', array['Motinagar', 'Moti Nagar Borabanda', 'Moti Nagar Circle']::text[], 78.42224, 17.45081), -- N2929526874
  ('Erragadda', array['Erra Gadda', 'Erragada', 'Erragadda Main Road']::text[], 78.43561, 17.44880), -- N2926974774
  ('SR Nagar', array['S R Nagar', 'Sanjeeva Reddy Nagar', 'Sanjeev Reddy Nagar']::text[], 78.44491, 17.44523), -- N2926974781
  ('Yousufguda', array['Yusufguda', 'Yousuf Guda', 'Yusuf Guda']::text[], 78.42799, 17.43875), -- N2926974787
  ('Borabanda', array['Bora Banda', 'Borabanda Main Road', 'Borabanda Bus Stand']::text[], 78.41542, 17.45167), -- N2926946736
  ('Sanath Nagar', array['Sanat Nagar', 'Sanathnagar', 'Sanath Nagar Industrial Estate']::text[], 78.44467, 17.45226), -- N2926974782
  ('Balanagar', array['Bala Nagar', 'Balanagar Industrial Area', 'Balanagar X Road']::text[], 78.42196, 17.47682), -- N11738179199 metro stop
  ('Moosapet', array['Musa Pet', 'Moosa Pet', 'Moosapet Y Junction']::text[], 78.42067, 17.46853), -- N2926310708
  ('Nallagandla', array['Nalla Gandla', 'Nallagandla Main Road', 'Nallagandla HUDA Layout']::text[], 78.30604, 17.47748), -- N2923222393
  ('Madinaguda', array['Madeenaguda', 'Madina Guda', 'Madinaguda Main Road']::text[], 78.34231, 17.49179), -- N2923222392
  ('Gowlidoddi', array['Gowli Doddi', 'Gowlidoddy', 'Gowlidoddi Gachibowli']::text[], 78.32619, 17.42905), -- N7098530570
  -- Central
  ('Begumpet', array['Begum Pet', 'Begumpet Main Road', 'Begumpet Airport']::text[], 78.46302, 17.44619), -- N1986350814
  ('Ameerpet', array['Amirpet', 'Ameer Pet', 'Ameerpet Junction']::text[], 78.44825, 17.43750), -- N2461447803
  ('Somajiguda', array['Somaji Guda', 'Somajiguda Circle', 'Raj Bhavan Road']::text[], 78.45852, 17.42551), -- N1986350818
  ('Panjagutta', array['Punjagutta', 'Punjaguta', 'Panja Gutta']::text[], 78.45175, 17.42542), -- N2461447806
  ('Masab Tank', array['Masabtank', 'Masab Tank Road', 'Masab Tank Flyover']::text[], 78.45075, 17.40296), -- N2935023028
  ('Khairatabad', array['Khairtabad', 'Khairat Abad', 'Khairatabad Circle']::text[], 78.46220, 17.41177), -- N1986351544
  ('Himayatnagar', array['Himayat Nagar', 'Himayath Nagar', 'Himayatnagar Main Road']::text[], 78.48346, 17.40397), -- N2935028749
  ('Narayanaguda', array['Narayanguda', 'Narayana Guda', 'Narayanguda X Roads']::text[], 78.48850, 17.39812), -- N2935028753
  ('Abids', array['Abid Road', 'Abids Road', 'Abids Circle']::text[], 78.47718, 17.38948), -- N2261561636
  ('Koti', array['Koti Main Road', 'Koti Bus Stand', 'Sultan Bazaar', 'Sultan Bazar']::text[], 78.48366, 17.38473), -- N2461524528
  ('Lakdikapul', array['Lakdi Ka Pul', 'Lakdi-ka-pul', 'Lakdi Kapul']::text[], 78.45995, 17.40537), -- N2935023026
  ('Nampally', array['Nampalli', 'Nam Pally', 'Hyderabad Deccan']::text[], 78.46601, 17.39185), -- N2460480721
  ('Chikkadpally', array['Chikkadapally', 'Chikkadpalli', 'Chikkadpally Main Road']::text[], 78.49763, 17.40094), -- N2935028745
  -- North and northeast
  ('Secunderabad', array['Secundrabad', 'Secunderabad Junction', 'Secbad']::text[], 78.50546, 17.43572), -- N7052069757 metro stop
  ('Padmarao Nagar', array['Padma Rao Nagar', 'PR Nagar', 'Walker Town']::text[], 78.50577, 17.42662), -- N2930536687
  ('Bowenpally', array['Bowenpalli', 'Bowen Pally', 'Old Bowenpally', 'New Bowenpally']::text[], 78.47923, 17.47554), -- N2924219004
  ('Trimulgherry', array['Tirumalagiri', 'Tirumalgiri', 'Trimulgherry Secunderabad']::text[], 78.50695, 17.47467), -- N2926901348
  ('Kompally', array['Kompalli', 'Kompally Junction', 'Kompally Main Road']::text[], 78.48836, 17.54499), -- GeoNames 1445797
  ('Alwal', array['Old Alwal', 'New Alwal', 'Alwal Road']::text[], 78.50886, 17.50223), -- N2923174834
  ('Yapral', array['Yapra', 'Yapral Main Road', 'Yapral Secunderabad']::text[], 78.54080, 17.50305), -- N2923196503
  ('Sainikpuri', array['Sainik Puri', 'Sainikpuri Main Road', 'Defence Colony Sainikpuri']::text[], 78.54249, 17.48922), -- N2924400682
  ('ECIL', array['E C I L', 'ECIL X Roads', 'ECIL Cross Roads', 'ECIL Junction', 'AS Rao Nagar']::text[], 78.57083, 17.47333), -- ECIL X Roads pin
  ('Malkajgiri', array['Malkaigiri', 'Malkaj Giri', 'Malkajgiri Main Road']::text[], 78.53690, 17.45118), -- N2929579785
  -- East and southeast
  ('Tarnaka', array['Tarnaka X Roads', 'Tarnaka Main Road', 'Osmania University Tarnaka']::text[], 78.52844, 17.42830), -- N7052069755 metro stop
  ('Habsiguda', array['Habsi Guda', 'Habsiguda X Roads', 'Habsiguda Main Road']::text[], 78.54269, 17.41548), -- N1361329778
  ('Nacharam', array['Nacha Ram', 'Nacharam IDA', 'Nacharam Industrial Area']::text[], 78.55281, 17.42849), -- N1939389683
  ('Uppal', array['Uppal Kalan', 'Uppal X Roads', 'Uppal Main Road']::text[], 78.56126, 17.40251), -- N2942958218
  ('Boduppal', array['Bod Uppal', 'Boduppal Main Road', 'Boduppal Municipal Corporation']::text[], 78.58278, 17.42008), -- N2935016447
  ('Pocharam', array['Pocharam IT Park', 'Pocharam Ghatkesar', 'Pocharam Infosys']::text[], 78.64222, 17.43661), -- N5390598311
  ('Ghatkesar', array['Ghatkeser', 'Ghat Kesar', 'Ghatkesar Main Road']::text[], 78.68430, 17.45108), -- N660559722
  ('Nagole', array['Nagol', 'Nagole X Roads', 'Nagole Main Road']::text[], 78.56012, 17.37753), -- N1595461956
  ('LB Nagar', array['L B Nagar', 'Lal Bahadur Nagar', 'LB Nagar Ring Road']::text[], 78.55109, 17.35016), -- N1323176691
  ('Dilsukhnagar', array['Dilsukh Nagar', 'Dil Sukh Nagar', 'Dilsukhnagar Main Road']::text[], 78.52562, 17.36887), -- N2948197393
  ('Kothapet', array['Kotha Pet', 'Kothapeta', 'Kothapet Fruit Market']::text[], 78.54024, 17.36716), -- N2183029329 Kothapet Rythu Bazaar
  ('Saroornagar', array['Saroor Nagar', 'Saroornagar Lake', 'Saroornagar Main Road']::text[], 78.53189, 17.35640), -- N2948307789
  ('Amberpet', array['Ambarpet', 'Amber Pet', 'Amberpet Main Road']::text[], 78.51750, 17.39472), -- GeoNames 1445344
  ('Ramanthapur', array['Ramantapur', 'Ramantapoor', 'Ramanthapur Main Road']::text[], 78.53838, 17.39193), -- locality pin
  ('Vanasthalipuram', array['Vanasthali Puram', 'Vanasthalipuram Main Road', 'Vanasthalipuram Phase 1']::text[], 78.56828, 17.33032), -- N2949077691
  ('Hayathnagar', array['Hayat Nagar', 'Hayath Nagar', 'Hayathnagar Main Road']::text[], 78.60454, 17.32811), -- N1323176693
  -- South and airport corridor
  ('Mehdipatnam', array['Mehdi Patnam', 'Mehadipatnam', 'Mehdipatnam Bus Depot']::text[], 78.43425, 17.39426), -- N2461496899
  ('Attapur', array['Atta Pur', 'Attapur Main Road', 'Attapur Ring Road']::text[], 78.43073, 17.36722), -- N2942982504
  ('Rajendranagar', array['Rajendra Nagar Hyderabad', 'Rajendranagar Mandal', 'Rajendranagar Main Road']::text[], 78.40201, 17.32003), -- N2949046158
  ('Shamshabad', array['Shaamshabad', 'Shamsabad', 'Shamshabad Airport Road']::text[], 78.39319, 17.26114) -- N245640121
) v(name, aliases, lng, lat)
where c.slug = 'hyderabad'
on conflict (city_id, name) do nothing;

insert into private.hubs (city_id, slug, name, point, sort_order)
select c.id, v.slug, v.name, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), v.ordinal
from private.cities c cross join (values
  ('hyd-hitec-mindspace', 'HITEC City / Mindspace', 78.38228, 17.44021, 1), -- W292816639
  ('hyd-gachibowli', 'Gachibowli', 78.35196, 17.44362, 2), -- N701232038
  ('hyd-financial-district', 'Financial District / Nanakramguda', 78.33798, 17.42178, 3), -- N13369264755
  ('hyd-madhapur', 'Madhapur', 78.39163, 17.44089, 4), -- N349267516
  ('hyd-kondapur', 'Kondapur', 78.37306, 17.45879, 5), -- N2237665097
  ('hyd-jubilee-banjara-hills', 'Jubilee Hills / Banjara Hills', 78.41371, 17.42820, 6), -- N6777782858
  ('hyd-begumpet-somajiguda', 'Begumpet / Somajiguda', 78.45693, 17.43757, 7), -- N2422172970
  ('hyd-secunderabad', 'Secunderabad', 78.50546, 17.43572, 8), -- N7052069757
  ('hyd-uppal-pocharam', 'Uppal / Pocharam', 78.64222, 17.43661, 9), -- N5390598311
  ('hyd-shamshabad-airport', 'Shamshabad / RGIA', 78.42993, 17.24029, 10) -- airport terminal
) v(slug, name, lng, lat, ordinal)
where c.slug = 'hyderabad'
on conflict (slug) do nothing;

alter table private.metro_stations
  drop constraint metro_stations_line_check,
  add constraint metro_stations_line_check check (line in (
    'Purple Line', 'Aqua Line', 'Purple & Aqua Line',
    'Green Line', 'Yellow Line', 'Pink Line',
    'Purple & Green Line', 'Green & Yellow Line', 'Yellow & Pink Line',
    'Red Line', 'Blue Line', 'Red & Blue Line', 'Red & Green Line', 'Blue & Green Line'
  ));

insert into private.metro_stations (city_id, slug, name, line, point, is_operational)
select c.id, v.slug, v.name, v.line, extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326), true
from private.cities c cross join (values
  ('hyd-miyapur', 'Miyapur', 'Red Line', 78.37303, 17.49654), -- N11737669097
  ('hyd-jntu-college', 'JNTU College', 'Red Line', 78.38887, 17.49866), -- N11737669094
  ('hyd-kphb-colony', 'KPHB Colony', 'Red Line', 78.40177, 17.49380), -- N11737669096
  ('hyd-kukatpally', 'Kukatpally', 'Red Line', 78.41164, 17.48509), -- N7040366286
  ('hyd-balanagar', 'Balanagar', 'Red Line', 78.42196, 17.47682), -- N11738179199
  ('hyd-moosapet', 'Moosapet', 'Red Line', 78.42604, 17.47197), -- N11738179189
  ('hyd-bharat-nagar', 'Bharat Nagar', 'Red Line', 78.43001, 17.46416), -- N11738179198
  ('hyd-erragadda', 'Erragadda', 'Red Line', 78.43346, 17.45733), -- N11738179196
  ('hyd-esi-hospital', 'ESI Hospital', 'Red Line', 78.43835, 17.44740), -- N11738179195
  ('hyd-sr-nagar', 'SR Nagar', 'Red Line', 78.44161, 17.44171), -- N6444553238
  ('hyd-ameerpet', 'Ameerpet', 'Red & Blue Line', 78.44479, 17.43572), -- N6447191882
  ('hyd-panjagutta', 'Panjagutta', 'Red Line', 78.45113, 17.42863), -- N11738663633
  ('hyd-irrum-manzil', 'Irrum Manzil', 'Red Line', 78.45610, 17.42056), -- N11738179193
  ('hyd-khairatabad', 'Khairatabad', 'Red Line', 78.46085, 17.41153), -- N11738179191
  ('hyd-lakdikapul', 'Lakdikapul', 'Red Line', 78.46502, 17.40391), -- N11738179190
  ('hyd-assembly', 'Assembly', 'Red Line', 78.47082, 17.39811), -- N11738179200
  ('hyd-nampally', 'Nampally', 'Red Line', 78.47015, 17.39240), -- N11738179188
  ('hyd-gandhi-bhavan', 'Gandhi Bhavan', 'Red Line', 78.47310, 17.38611), -- N11738179194
  ('hyd-osmania-medical-college', 'Osmania Medical College', 'Red Line', 78.48113, 17.38235), -- N11738179187
  ('hyd-mg-bus-station', 'MG Bus Station', 'Red & Green Line', 78.48620, 17.37986), -- N7208768626
  ('hyd-malakpet', 'Malakpet', 'Red Line', 78.49394, 17.37719), -- N7208768628
  ('hyd-new-market', 'New Market', 'Red Line', 78.50318, 17.37343), -- N10279821749
  ('hyd-musarambagh', 'Musarambagh', 'Red Line', 78.51195, 17.37107), -- N7246815452
  ('hyd-dilsukhnagar', 'Dilsukhnagar', 'Red Line', 78.52572, 17.36855), -- N11737669099
  ('hyd-chaitanyapuri', 'Chaitanyapuri', 'Red Line', 78.53594, 17.36829), -- N11738179197
  ('hyd-victoria-memorial', 'Victoria Memorial', 'Red Line', 78.54393, 17.36185), -- N11737669098
  ('hyd-lb-nagar', 'LB Nagar', 'Red Line', 78.54791, 17.34983), -- N11737669100
  ('hyd-raidurg', 'Raidurg', 'Blue Line', 78.37718, 17.44218), -- N7052069775
  ('hyd-hitec-city', 'HITEC City', 'Blue Line', 78.38314, 17.44901), -- N6444553239
  ('hyd-durgam-cheruvu', 'Durgam Cheruvu', 'Blue Line', 78.38757, 17.44295), -- N6451675812
  ('hyd-madhapur', 'Madhapur', 'Blue Line', 78.40043, 17.43726), -- N9144573053
  ('hyd-peddamma-gudi', 'Peddamma Gudi', 'Blue Line', 78.40837, 17.43065), -- N7052069774
  ('hyd-jubilee-hills-check-post', 'Jubilee Hills Check Post', 'Blue Line', 78.41371, 17.42820), -- N6777782858
  ('hyd-road-no-5-jubilee-hills', 'Road No. 5 Jubilee Hills', 'Blue Line', 78.42321, 17.43005), -- N7052069772
  ('hyd-yusufguda', 'Yusufguda', 'Blue Line', 78.42732, 17.43511), -- N6672440858
  ('hyd-madhura-nagar', 'Madhura Nagar', 'Blue Line', 78.43910, 17.43697), -- N7052069770
  ('hyd-begumpet', 'Begumpet', 'Blue Line', 78.45693, 17.43757), -- N2422172970
  ('hyd-prakash-nagar', 'Prakash Nagar', 'Blue Line', 78.46587, 17.44489), -- N7052069766
  ('hyd-rasoolpura', 'Rasoolpura', 'Blue Line', 78.47641, 17.44361), -- N7052069760
  ('hyd-paradise', 'Paradise', 'Blue Line', 78.48624, 17.44347), -- N7052069759
  ('hyd-parade-ground', 'Parade Ground', 'Blue & Green Line', 78.49747, 17.44319), -- N7052069758
  ('hyd-secunderabad-east', 'Secunderabad East', 'Blue Line', 78.50546, 17.43572), -- N7052069757
  ('hyd-mettuguda', 'Mettuguda', 'Blue Line', 78.51958, 17.43552), -- N7052069756
  ('hyd-tarnaka', 'Tarnaka', 'Blue Line', 78.52844, 17.42830), -- N7052069755
  ('hyd-habsiguda', 'Habsiguda', 'Blue Line', 78.54055, 17.42018), -- N7052069754
  ('hyd-ngri', 'NGRI', 'Blue Line', 78.54633, 17.41483), -- N7052069753
  ('hyd-stadium', 'Stadium', 'Blue Line', 78.55425, 17.40740), -- N7052069752
  ('hyd-uppal', 'Uppal', 'Blue Line', 78.56018, 17.40016), -- N7052069749
  ('hyd-nagole', 'Nagole', 'Blue Line', 78.55882, 17.39077), -- N6447168562
  ('hyd-jbs-parade-ground', 'JBS Parade Ground', 'Green Line', 78.49648, 17.44882), -- N7201054971
  ('hyd-secunderabad-west', 'Secunderabad West', 'Green Line', 78.49952, 17.43380), -- N7358663518
  ('hyd-gandhi-hospital', 'Gandhi Hospital', 'Green Line', 78.50196, 17.42552), -- N7358663506
  ('hyd-musheerabad', 'Musheerabad', 'Green Line', 78.49951, 17.41787), -- N7358663503
  ('hyd-rtc-x-roads', 'RTC X Roads', 'Green Line', 78.49680, 17.40703), -- N7206794919
  ('hyd-chikkadpally', 'Chikkadpally', 'Green Line', 78.49490, 17.40036), -- N7358663502
  ('hyd-narayanaguda', 'Narayanaguda', 'Green Line', 78.48996, 17.39437), -- N7358663501
  ('hyd-sultan-bazaar', 'Sultan Bazaar', 'Green Line', 78.48402, 17.38445) -- N7358663499
) v(slug, name, line, lng, lat)
where c.slug = 'hyderabad'
on conflict (slug) do nothing;


-- OSRM 26.11.0 driving matrix from the 2026-12-23 OpenStreetMap France Telangana extract.
-- Minimum road distance among the 8 nearest stations.
-- Localities that snap to the same road point as a station use the straight-line fallback.
insert into private.locality_metro_routes (locality_id, station_id, road_distance_m, road_seconds, source)
select l.id, m.id, v.road_distance_m, v.road_seconds, 'osrm'
from (values
  ('HITEC City', 'hyd-hitec-city', 887, 95),
  ('Gachibowli', 'hyd-raidurg', 5266, 527),
  ('Kondapur', 'hyd-hitec-city', 2492, 228),
  ('Madhapur', 'hyd-durgam-cheruvu', 549, 42),
  ('Jubilee Hills', 'hyd-peddamma-gudi', 762, 87),
  ('Banjara Hills', 'hyd-irrum-manzil', 3422, 298),
  ('Kukatpally', 'hyd-kukatpally', 1159, 111),
  ('KPHB Colony', 'hyd-kphb-colony', 913, 109),
  ('Miyapur', 'hyd-miyapur', 1952, 176),
  ('Manikonda', 'hyd-raidurg', 4084, 383),
  ('Financial District', 'hyd-raidurg', 6724, 484),
  ('Kokapet', 'hyd-raidurg', 11826, 767),
  ('Narsingi', 'hyd-raidurg', 8313, 642),
  ('Tellapur', 'hyd-miyapur', 11354, 920),
  ('Tolichowki', 'hyd-jubilee-hills-check-post', 4964, 436),
  ('Shaikpet', 'hyd-jubilee-hills-check-post', 3992, 368),
  ('Raidurg', 'hyd-raidurg', 4342, 425),
  ('Mindspace', 'hyd-hitec-city', 1428, 158),
  ('Hafeezpet', 'hyd-miyapur', 4893, 393),
  ('Chandanagar', 'hyd-miyapur', 5500, 440),
  ('Lingampally', 'hyd-miyapur', 7312, 616),
  ('Bachupally', 'hyd-miyapur', 7080, 554),
  ('Nizampet', 'hyd-kphb-colony', 4258, 298),
  ('Pragathi Nagar', 'hyd-kphb-colony', 3720, 365),
  ('Kothaguda', 'hyd-hitec-city', 3791, 382),
  ('Serilingampally', 'hyd-raidurg', 5246, 439),
  ('Patancheru', 'hyd-miyapur', 12638, 974),
  ('Kollur', 'hyd-miyapur', 18317, 1514),
  ('Mokila', 'hyd-miyapur', 25427, 1992),
  ('Puppalaguda', 'hyd-raidurg', 7101, 745),
  ('Khajaguda', 'hyd-raidurg', 5830, 426),
  ('Moti Nagar', 'hyd-erragadda', 3089, 287),
  ('Erragadda', 'hyd-esi-hospital', 1334, 129),
  ('SR Nagar', 'hyd-esi-hospital', 1270, 193),
  ('Yousufguda', 'hyd-madhura-nagar', 1374, 139),
  ('Borabanda', 'hyd-erragadda', 3277, 294),
  ('Sanath Nagar', 'hyd-esi-hospital', 1572, 236),
  ('Moosapet', 'hyd-moosapet', 1110, 113),
  ('Nallagandla', 'hyd-miyapur', 8902, 702),
  ('Madinaguda', 'hyd-miyapur', 4477, 391),
  ('Gowlidoddi', 'hyd-raidurg', 7777, 533),
  ('Begumpet', 'hyd-rasoolpura', 1921, 173),
  ('Ameerpet', 'hyd-ameerpet', 864, 119),
  ('Somajiguda', 'hyd-irrum-manzil', 1871, 233),
  ('Panjagutta', 'hyd-irrum-manzil', 1194, 144),
  ('Masab Tank', 'hyd-khairatabad', 2208, 223),
  ('Khairatabad', 'hyd-khairatabad', 574, 86),
  ('Himayatnagar', 'hyd-narayanaguda', 1964, 175),
  ('Narayanaguda', 'hyd-narayanaguda', 671, 74),
  ('Abids', 'hyd-gandhi-bhavan', 1162, 105),
  ('Koti', 'hyd-osmania-medical-college', 684, 98),
  ('Lakdikapul', 'hyd-khairatabad', 864, 91),
  ('Nampally', 'hyd-nampally', 1202, 119),
  ('Chikkadpally', 'hyd-chikkadpally', 538, 53),
  ('Padmarao Nagar', 'hyd-gandhi-hospital', 1322, 118),
  ('Bowenpally', 'hyd-jbs-parade-ground', 4313, 423),
  ('Trimulgherry', 'hyd-jbs-parade-ground', 3648, 359),
  ('Kompally', 'hyd-jbs-parade-ground', 12862, 1052),
  ('Alwal', 'hyd-jbs-parade-ground', 7259, 593),
  ('Yapral', 'hyd-jbs-parade-ground', 9117, 684),
  ('Sainikpuri', 'hyd-secunderabad-east', 8548, 767),
  ('ECIL', 'hyd-tarnaka', 7597, 693),
  ('Malkajgiri', 'hyd-mettuguda', 3336, 302),
  ('Habsiguda', 'hyd-ngri', 714, 160),
  ('Nacharam', 'hyd-ngri', 2551, 216),
  ('Uppal', 'hyd-uppal', 1591, 197),
  ('Boduppal', 'hyd-uppal', 5980, 523),
  ('Pocharam', 'hyd-uppal', 12243, 1059),
  ('Ghatkesar', 'hyd-uppal', 15840, 1229),
  ('Nagole', 'hyd-uppal', 2899, 271),
  ('LB Nagar', 'hyd-lb-nagar', 1209, 134),
  ('Dilsukhnagar', 'hyd-dilsukhnagar', 311, 52),
  ('Kothapet', 'hyd-victoria-memorial', 897, 90),
  ('Saroornagar', 'hyd-chaitanyapuri', 2272, 236),
  ('Amberpet', 'hyd-narayanaguda', 3649, 352),
  ('Ramanthapur', 'hyd-stadium', 3848, 410),
  ('Vanasthalipuram', 'hyd-lb-nagar', 3707, 302),
  ('Hayathnagar', 'hyd-lb-nagar', 6957, 569),
  ('Mehdipatnam', 'hyd-khairatabad', 4816, 406),
  ('Attapur', 'hyd-gandhi-bhavan', 8646, 785),
  ('Rajendranagar', 'hyd-lakdikapul', 14392, 997),
  ('Shamshabad', 'hyd-gandhi-bhavan', 19646, 1487)
) v(locality_name, station_slug, road_distance_m, road_seconds)
join private.cities c on c.slug = 'hyderabad'
join private.localities l on l.city_id = c.id and l.name = v.locality_name
join private.metro_stations m on m.city_id = c.id and m.slug = v.station_slug
on conflict (locality_id) do nothing;

-- The ingest writer's city policy also governs its existing locality and PG reads.
-- Public geo and catalog readers keep their public_enabled checks.
alter policy ingest_read_live_cities on private.cities
  using (public_enabled or slug = 'hyderabad');

-- The ingest RPCs run as gjh_ingest_writer and use its RLS policy for city visibility.
create or replace function public.ingest_claim_sources(p_force boolean default false, p_handles text[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  claimed jsonb;
  lease_start timestamptz := clock_timestamp();
begin
  with expired as (
    update private.ingest_runs
      set status = 'failed', finished_at = lease_start, lease_until = null, error = 'Run lease expired'
      where status = 'running' and lease_until <= lease_start
      returning source_id
  )
  update private.ingest_sources s
    set consecutive_failures = s.consecutive_failures + 1,
      paused_reason = coalesce(s.paused_reason,
        case when s.consecutive_failures >= 4 then 'Five consecutive run failures' end)
    from expired where s.id = expired.source_id;

  with due as (
    select s.id
    from private.ingest_sources s
    where exists (select 1 from private.cities c where c.id = s.city_id)
      and s.enabled and s.paused_reason is null and s.cadence_minutes > 0
      and (p_handles is null or s.handle = any(p_handles))
      and (p_handles is not null or s.config->>'archive_only' is distinct from 'true')
      and (p_force is true or s.last_run_at is null
        or s.last_run_at + make_interval(mins => s.cadence_minutes) <= lease_start)
      and not exists (select 1 from private.ingest_runs r where r.source_id = s.id and r.status = 'running')
    order by s.last_run_at nulls first, s.id
    for update of s skip locked
  ), runs as (
    insert into private.ingest_runs (source_id, started_at, lease_until)
    select id, lease_start, lease_start + interval '5 minutes' from due
    on conflict (source_id) where status = 'running' do nothing
    returning id, source_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'run_id', r.id, 'source_id', s.id, 'kind', s.kind, 'handle', s.handle,
    'label', s.label, 'city', c.slug, 'config', s.config, 'cursor', s.cursor, 'cadence_minutes', s.cadence_minutes
  ) order by s.handle), '[]'::jsonb)
  into claimed from runs r join private.ingest_sources s on s.id = r.source_id
  join private.cities c on c.id = s.city_id;
  return claimed;
end
$$;

create or replace function public.ingest_localities(p_city text default 'pune')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'name', l.name, 'aliases', l.aliases,
    'lng', extensions.st_x(l.representative_point), 'lat', extensions.st_y(l.representative_point)
  ) order by l.name), '[]'::jsonb)
  from private.localities l join private.cities c on c.id = l.city_id
  where c.slug = p_city and l.representative_point is not null
$$;

create or replace function public.ingest_lookup_society(p_locality_id uuid, p_norm_name text, p_city text default 'pune')
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object(
      'hit', true, 'id', s.id, 'name', s.name, 'miss', s.miss, 'confidence', s.confidence,
      'lng', extensions.st_x(s.point), 'lat', extensions.st_y(s.point)
    )
    from private.geocoded_societies s join private.cities c on c.id = s.city_id
    where c.slug = p_city
      and (p_locality_id is null or exists (
        select 1 from private.localities l where l.id = p_locality_id and l.city_id = c.id
      ))
      and (
      (s.locality_id = p_locality_id and (s.norm_name = p_norm_name
        or (not s.miss and extensions.similarity(s.norm_name, p_norm_name) >= 0.72)))
      or (s.locality_id is null and s.norm_name = p_norm_name)
    )
    order by case when s.norm_name = p_norm_name and s.locality_id = p_locality_id then 0
      when s.norm_name = p_norm_name then 1 else 2 end,
      extensions.similarity(s.norm_name, p_norm_name) desc, s.checked_at desc, s.id
    limit 1
  ), jsonb_build_object('hit', false, 'id', null, 'name', null, 'miss', null, 'confidence', null, 'lng', null, 'lat', null))
$$;

create or replace function public.ingest_cache_society(
  p_locality_id uuid, p_name text, p_norm_name text, p_lng double precision, p_lat double precision,
  p_provider text, p_confidence numeric, p_miss boolean, p_city text default 'pune'
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  selected_city_id uuid;
  city_bounds extensions.geometry;
  society_point extensions.geometry;
  society_id uuid;
begin
  select c.id, c.bounds into selected_city_id, city_bounds from private.cities c where c.slug = p_city;
  if not p_miss and p_lng between -180 and 180 and p_lat between -90 and 90 then
    society_point := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326);
  end if;
  if selected_city_id is null or p_miss is null or coalesce(length(btrim(p_norm_name)), 0) = 0 or coalesce(length(btrim(p_name)), 0) = 0
    or (p_locality_id is not null and not exists (
      select 1 from private.localities l where l.id = p_locality_id and l.city_id = selected_city_id
    )) or (not p_miss and (extensions.st_covers(city_bounds, society_point) is not true))
    or (p_confidence is not null and p_confidence not between 0 and 1)
  then raise exception using errcode = '22023', message = 'Invalid city society cache entry'; end if;

  insert into private.geocoded_societies (city_id, locality_id, name, norm_name, point, provider, confidence, miss)
  values (selected_city_id, p_locality_id, p_name, p_norm_name, society_point,
    p_provider, p_confidence, p_miss)
  on conflict (city_id, norm_name, locality_id) do update set
    name = excluded.name, point = excluded.point, provider = excluded.provider,
    confidence = excluded.confidence, miss = excluded.miss, checked_at = now()
  returning id into society_id;
  return society_id;
end
$$;

-- Manual previews require a public city. Ingest previews use the writer's RLS policy.
create or replace function private.validate_share_preview(p_preview jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
 p extensions.geometry;
 city_bounds extensions.geometry;
 bhk numeric;
 pg_sharing numeric;
 available_on text;
begin
 if jsonb_typeof(p_preview) is distinct from 'object' or length(p_preview::text)>30000
  or (p_preview-array['title','locality_id','category','rent_basis','point','precision','charges',
    'property_id','source_url','posted_on','broker_hint','society','bhk','pg_sharing','gender','furnishing',
    'available_on','diet','no_smoking','no_alcohol','attached_washroom','vibe'])<>'{}'::jsonb
  or length(coalesce(btrim(p_preview->>'title'),'')) not between 1 and 180
  or coalesce(p_preview->>'category','') not in ('room','flat','pg')
  or (p_preview->>'rent_basis' is not null and p_preview->>'rent_basis' not in ('room','flat','bed'))
  or coalesce(p_preview->>'precision','approx_area') not in ('approx_area','exact_society')
  or length(coalesce(p_preview->>'source_url',''))>512
  or length(coalesce(p_preview->>'society',''))>180
 then raise exception using errcode='22023',message='Invalid public field preview'; end if;
 bhk:=case when jsonb_typeof(p_preview->'bhk')='number' then (p_preview->>'bhk')::numeric end;
 pg_sharing:=case when jsonb_typeof(p_preview->'pg_sharing')='number' then (p_preview->>'pg_sharing')::numeric end;
 available_on:=p_preview->>'available_on';
 if (p_preview->>'bhk' is not null and (bhk is null or bhk<>trunc(bhk) or bhk not between 0 and 10))
  or (p_preview->>'pg_sharing' is not null and (pg_sharing is null or pg_sharing<>trunc(pg_sharing) or pg_sharing not between 1 and 10))
  or p_preview->>'gender' not in ('male','female','any')
  or p_preview->>'furnishing' not in ('unfurnished','semi_furnished','furnished')
  or p_preview->>'diet' not in ('veg_only','veg_preferred','no_restriction')
  or p_preview->>'vibe' not in ('peaceful','balanced','social')
  or (p_preview->>'no_smoking' is not null and jsonb_typeof(p_preview->'no_smoking')<>'boolean')
  or (p_preview->>'no_alcohol' is not null and jsonb_typeof(p_preview->'no_alcohol')<>'boolean')
  or (p_preview->>'attached_washroom' is not null and jsonb_typeof(p_preview->'attached_washroom')<>'boolean')
 then raise exception using errcode='22023',message='Invalid structured preview field'; end if;
 if available_on is not null then
   if jsonb_typeof(p_preview->'available_on')<>'string' or available_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   then raise exception using errcode='22023',message='Invalid availability date'; end if;
   begin
     perform available_on::date;
   exception when datetime_field_overflow or invalid_datetime_format then
     raise exception using errcode='22023',message='Invalid availability date';
   end;
 end if;
 select c.bounds into city_bounds from private.localities l join private.cities c on c.id=l.city_id
   where l.id=(p_preview->>'locality_id')::uuid
     and (c.public_enabled or current_user = 'gjh_ingest_writer');
 if not found then raise exception using errcode='22023',message='Choose a locality in a live city'; end if;
 p:=private.hunt_point(p_preview->'point');
 if extensions.st_covers(city_bounds, p) is not true
 then raise exception using errcode='22023',message='Confirm a point within the locality city bounds before requesting publication'; end if;
 if p_preview->>'property_id' is not null and (p_preview->>'category'<>'pg' or not exists(
   select 1 from private.properties where id=(p_preview->>'property_id')::uuid and is_public and category='pg'
   and locality_id=(p_preview->>'locality_id')::uuid
 )) then raise exception using errcode='22023',message='PG place does not match the reviewed vacancy'; end if;
 perform private.hunt_charges(coalesce(p_preview->'charges','[]'));
 return p_preview;
end
$$;
