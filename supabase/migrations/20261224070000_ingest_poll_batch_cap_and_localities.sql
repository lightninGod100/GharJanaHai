-- Give every due source a turn and keep timeouts with saved progress out of the pause counter.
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
      returning id, source_id, fetched, new_items, dup_items, skipped_items
  ), outcomes as (
    select r.source_id,
      r.fetched > 0 or r.new_items > 0 or r.dup_items > 0 or r.skipped_items > 0 or exists (
        select 1 from private.ingest_items i where i.run_id = r.id
      ) as made_progress
    from expired r
  )
  update private.ingest_sources s
    set last_run_at = lease_start,
      consecutive_failures = s.consecutive_failures + case when o.made_progress then 0 else 1 end,
      paused_reason = coalesce(s.paused_reason,
        case when not o.made_progress and s.consecutive_failures >= 4 then 'Five consecutive run failures' end)
    from outcomes o where s.id = o.source_id;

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
    order by coalesce(s.last_run_at, '1970-01-01'::timestamptz), s.handle
    limit case when p_handles is null then 3 end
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
  ) order by coalesce(s.last_run_at, '1970-01-01'::timestamptz), s.handle), '[]'::jsonb)
  into claimed from runs r join private.ingest_sources s on s.id = r.source_id
  join private.cities c on c.id = s.city_id;
  return claimed;
end
$$;

do $$
begin
  if to_regclass('cron.job') is not null then
    if exists (
      select 1 from cron.job where jobname = 'gharjanahai-ingest-poll' and schedule <> '*/10 * * * *'
    ) then
      perform cron.schedule('gharjanahai-ingest-poll', '*/10 * * * *', 'select private.trigger_ingest_poll()');
    end if;
  end if;
end
$$;

update private.ingest_sources
set consecutive_failures = 0, paused_reason = null
where handle in (
  'magicbricks_delhi_ncr', 'magicbricks_mumbai',
  'nobroker_bengaluru', 'nobroker_chennai', 'nobroker_delhi_ncr', 'nobroker_mumbai',
  'nobroker_pg_bengaluru', 'nobroker_pg_chennai', 'nobroker_pg_delhi_ncr'
)
  and (consecutive_failures <> 0 or paused_reason is not null);

-- Sohna town lies south of the original NCR envelope.
update private.cities
set bounds = extensions.st_makeenvelope(
  extensions.st_xmin(bounds), 28.23, extensions.st_xmax(bounds), extensions.st_ymax(bounds), 4326
)
where slug = 'delhi_ncr' and extensions.st_ymin(bounds) > 28.23;

-- OpenStreetMap representative pins. N, W and R identify nodes, ways and relations.
-- Use mapped landmarks within sectors when OSM lacks a named sector feature.
-- Qualify Delhi's Moti Nagar because Hyderabad already uses the unqualified name.
insert into private.localities (city_id, name, aliases, representative_point)
select c.id, seed.name, seed.aliases,
  extensions.st_setsrid(extensions.st_makepoint(seed.lng, seed.lat), 4326)
from (values
  ('delhi_ncr', 'GTB Nagar', array['Guru Tegh Bahadur Nagar']::text[], 77.2063998, 28.6981333), -- N913485885
  ('delhi_ncr', 'Jia Sarai', array[]::text[], 77.1892765, 28.5461083), -- R3761785
  ('delhi_ncr', 'Sainik Farm', array[]::text[], 77.2160725, 28.5037460), -- R3777724
  ('delhi_ncr', 'Vasant Vihar', array[]::text[], 77.1628475, 28.5602932), -- R3646066
  ('delhi_ncr', 'Moti Nagar Delhi', array['Moti Nagar New Delhi', 'Delhi Moti Nagar']::text[], 77.1396062, 28.6617255), -- R3563163
  ('delhi_ncr', 'Shakarpur', array[]::text[], 77.2793769, 28.6280760), -- N10815246201
  ('delhi_ncr', 'Naraina', array[]::text[], 77.1349668, 28.6264562), -- N10815131302
  ('delhi_ncr', 'Kapas Hera', array['Kapashera']::text[], 77.0823049, 28.5272950), -- N2699856900
  ('delhi_ncr', 'Najafgarh', array[]::text[], 76.9823908, 28.6123040), -- R3592177
  ('delhi_ncr', 'Saidulajab', array['Said-ul-Ajaib']::text[], 77.2020308, 28.5207609), -- N6265702967
  ('delhi_ncr', 'Gaur City', array[]::text[], 77.4295130, 28.6061672), -- W1360310371
  ('delhi_ncr', 'Sohna', array[]::text[], 77.0670992, 28.2459908), -- N1307288992
  ('delhi_ncr', 'Gwal Pahari', array[]::text[], 77.1480585, 28.4326344), -- W1368612439
  ('delhi_ncr', 'Chakkarpur', array['Chakarpur']::text[], 77.0859408, 28.4722300), -- N325428903
  ('delhi_ncr', 'Sector 15 Gurgaon', array['Gurgaon Sector 15', 'Sector 15 Gurugram', 'Gurugram Sector 15']::text[], 77.0460104, 28.4614487), -- R3596559
  ('delhi_ncr', 'Sector 28 Gurgaon', array['Gurgaon Sector 28', 'Sector 28 Gurugram', 'Gurugram Sector 28']::text[], 77.0825722, 28.4741302), -- R3578376
  ('delhi_ncr', 'Sector 33 Gurgaon', array['Gurgaon Sector 33', 'Sector 33 Gurugram', 'Gurugram Sector 33']::text[], 77.0251655, 28.4384785), -- R3596109
  ('delhi_ncr', 'Sector 38 Gurgaon', array['Gurgaon Sector 38', 'Sector 38 Gurugram', 'Gurugram Sector 38']::text[], 77.0403538, 28.4351423), -- R3603990
  ('delhi_ncr', 'Sector 39 Gurgaon', array['Gurgaon Sector 39', 'Sector 39 Gurugram', 'Gurugram Sector 39']::text[], 77.0504724, 28.4423675), -- R3603814
  ('delhi_ncr', 'Sector 46 Gurgaon', array['Gurgaon Sector 46', 'Sector 46 Gurugram', 'Gurugram Sector 46']::text[], 77.0584045, 28.4359133), -- R3603991
  ('delhi_ncr', 'Sector 48 Gurgaon', array['Gurgaon Sector 48', 'Sector 48 Gurugram', 'Gurugram Sector 48']::text[], 77.0394627, 28.4104903), -- N2735894483
  ('delhi_ncr', 'Sector 51 Gurgaon', array['Gurgaon Sector 51', 'Sector 51 Gurugram', 'Gurugram Sector 51']::text[], 77.0666877, 28.4287011), -- R3604066
  ('delhi_ncr', 'Sector 52 Gurgaon', array['Gurgaon Sector 52', 'Sector 52 Gurugram', 'Gurugram Sector 52']::text[], 77.0795276, 28.4368166), -- R3604067
  ('delhi_ncr', 'Sector 54 Gurgaon', array['Gurgaon Sector 54', 'Sector 54 Gurugram', 'Gurugram Sector 54']::text[], 77.1112654, 28.4421059), -- R3586366
  ('delhi_ncr', 'Sector 69 Gurgaon', array['Gurgaon Sector 69', 'Sector 69 Gurugram', 'Gurugram Sector 69']::text[], 77.0372311, 28.3960701), -- N2735894470
  ('delhi_ncr', 'Sector 72 Gurgaon', array['Gurgaon Sector 72', 'Sector 72 Gurugram', 'Gurugram Sector 72']::text[], 77.0290772, 28.4159257), -- R3611760
  ('delhi_ncr', 'Sector 84 Gurgaon', array['Gurgaon Sector 84', 'Sector 84 Gurugram', 'Gurugram Sector 84']::text[], 76.9634486, 28.4088535), -- W1579340749
  ('delhi_ncr', 'Sector 34 Noida', array['Noida Sector 34']::text[], 77.3604675, 28.5837242), -- W28243740
  ('delhi_ncr', 'Sector 43 Noida', array['Noida Sector 43']::text[], 77.3516790, 28.5575946), -- W68791294
  ('delhi_ncr', 'Sector 44 Noida', array['Noida Sector 44']::text[], 77.3381716, 28.5531837), -- W68791348
  ('delhi_ncr', 'Sector 70 Noida', array['Noida Sector 70']::text[], 77.3842607, 28.5976614), -- W71689141
  ('delhi_ncr', 'Sector 73 Noida', array['Noida Sector 73']::text[], 77.3871884, 28.5895831), -- N7176032134
  ('delhi_ncr', 'Sector 74 Noida', array['Noida Sector 74']::text[], 77.3903287, 28.5719845), -- W1426780894
  ('delhi_ncr', 'Sector 119 Noida', array['Noida Sector 119']::text[], 77.4005231, 28.5888280), -- N10728950306
  ('delhi_ncr', 'Sector 121 Noida', array['Noida Sector 121']::text[], 77.3974225, 28.6029849), -- N5389456174
  ('delhi_ncr', 'Sector 134 Noida', array['Noida Sector 134']::text[], 77.3813892, 28.5033182), -- W474623177
  ('delhi_ncr', 'Sector 135 Noida', array['Noida Sector 135']::text[], 77.4000326, 28.4980047), -- W170571248
  ('delhi_ncr', 'Sector 168 Noida', array['Noida Sector 168']::text[], 77.4091731, 28.4932062), -- N8234846257
  ('delhi_ncr', 'Gurgaon', array['Gurugram']::text[], 77.0299194, 28.4646148), -- N2718939516
  ('delhi_ncr', 'Noida', array[]::text[], 77.3272147, 28.5706333), -- R18814682
  ('hyderabad', 'Gopanpally', array['Gopanapalli']::text[], 78.3077547, 17.4453766), -- W1449395879
  ('hyderabad', 'Osman Nagar', array[]::text[], 78.2825102, 17.4426561), -- N13674514703
  ('hyderabad', 'Bandlaguda Jagir', array[]::text[], 78.3907531, 17.3506317), -- N7392859727
  ('hyderabad', 'Narepally', array['Narapally']::text[], 78.6333762, 17.4088497), -- W354057350
  ('hyderabad', 'Film Nagar', array[]::text[], 78.4105031, 17.4140574), -- N4711652890
  ('hyderabad', 'Neknampur', array[]::text[], 78.3751760, 17.3915525), -- N2935018016
  ('hyderabad', 'Bolarum', array[]::text[], 78.5155062, 17.5298230), -- N2921494803
  ('hyderabad', 'Chitrapuri Colony', array[]::text[], 78.3798412, 17.4194940), -- N2930528721
  ('hyderabad', 'Kachiguda', array['Kacheguda']::text[], 78.4946205, 17.3900402), -- R7866628
  ('hyderabad', 'Madhura Nagar', array[]::text[], 78.4390961, 17.4386754), -- N2926974776
  ('hyderabad', 'Medchal', array[]::text[], 78.4843146, 17.6339929), -- N571170940
  ('hyderabad', 'Cherlapally', array[]::text[], 78.6024858, 17.4687455), -- N2926905064
  ('hyderabad', 'Marredpally', array[]::text[], 78.5048972, 17.4507936), -- R9823218
  ('hyderabad', 'Mallapur', array[]::text[], 78.5788551, 17.4405369), -- N2929597503
  ('hyderabad', 'Shilpa Hills', array[]::text[], 78.3716364, 17.4654700), -- N4718784219
  ('bengaluru', 'Chikkakannalli', array['Hadosiddapura', 'Chikkakanneli']::text[], 77.6977928, 12.8991640), -- R17421299
  ('bengaluru', 'Konappana Agrahara', array[]::text[], 77.6681690, 12.8528618), -- N459510391
  ('bengaluru', 'Attibele', array[]::text[], 77.7712834, 12.7782588), -- N4970985923
  ('bengaluru', 'Kanakapura Road', array[]::text[], 77.5411300, 12.8743499), -- W47888627
  ('bengaluru', 'Kogilu', array[]::text[], 77.6167721, 13.1039730), -- N11821173928
  ('bengaluru', 'SR Layout', array[]::text[], 77.6506725, 12.9547060), -- W266744402
  ('bengaluru', 'Sultanpalya', array[]::text[], 77.6039706, 13.0266392), -- N1722627985
  ('pune', 'Amanora Park Town', array[]::text[], 73.9470513, 18.5170230), -- W359969704
  ('pune', 'Rahatani', array[]::text[], 73.7959899, 18.6024826), -- N10252853326
  ('pune', 'Moshi', array[]::text[], 73.8437842, 18.6608250), -- N13180319828
  ('pune', 'Nigdi', array[]::text[], 73.7778262, 18.6607674), -- N681316519
  ('pune', 'Gahunje', array[]::text[], 73.7020767, 18.6668233), -- N9506703035
  ('pune', 'Fursungi', array['Phursungi']::text[], 73.9791077, 18.4726271), -- N10310549704
  ('pune', 'Sopan Baug', array['Uday Baug']::text[], 73.9014013, 18.5141709), -- W52768095
  ('pune', 'Mohammadwadi', array['Mohammed Wadi']::text[], 73.9296571, 18.4837267), -- W1563012239
  ('chennai', 'Mambalam', array['Mambalam East', 'Mambalam West', 'West Mambalam']::text[], 80.2277752, 13.0380662), -- N2481259006
  ('chennai', 'Egattur', array['Egattur OMR']::text[], 80.2324743, 12.8355499), -- W130109222
  ('chennai', 'Rajakilpakkam', array[]::text[], 80.1544267, 12.9178445), -- N256197946
  ('chennai', 'Kottivakkam', array[]::text[], 80.2615033, 12.9705053), -- N306113450
  ('chennai', 'Kotturpuram', array[]::text[], 80.2435512, 13.0193703), -- N249497870
  ('chennai', 'Virugambakkam', array[]::text[], 80.1916925, 13.0522640), -- N300218898
  ('chennai', 'Nolambur', array[]::text[], 80.1682206, 13.0747182), -- N1446805946
  ('chennai', 'Alapakkam', array[]::text[], 80.1654347, 13.0499010), -- N978454693
  ('chennai', 'Chetpet', array[]::text[], 80.2437973, 13.0717448), -- N247975048
  ('chennai', 'Ayanavaram', array[]::text[], 80.2354100, 13.0946157), -- N257937905
  ('mumbai', 'Mahalaxmi', array['Mahalakshmi']::text[], 72.8186798, 18.9892129), -- N495197492
  ('mumbai', 'Tilak Nagar', array[]::text[], 72.8978464, 19.0692377), -- N1640461335
  ('mumbai', 'Yari Road', array[]::text[], 72.8100791, 19.1382589), -- W74891308
  ('mumbai', 'Marve Road', array['Malvani']::text[], 72.8146844, 19.1966680), -- W1169793262
  ('mumbai', 'Bhakti Park', array[]::text[], 72.8795682, 19.0278681), -- N631475927
  ('mumbai', 'Chedda Nagar', array['Chheda Nagar']::text[], 72.9066681, 19.0669244), -- N5913464569
  ('mumbai', 'Vartak Nagar', array[]::text[], 72.9627101, 19.2155371) -- N1643429092
) seed(city, name, aliases, lng, lat)
join private.cities c on c.slug = seed.city
on conflict (city_id, name) do nothing;

-- Existing pins already cover these spelling variants, neighbourhoods and societies.
-- Chennai's existing Solinganallur alias also covers the lowercase spelling.
with alias_seeds(city, name, aliases) as (values
  ('delhi_ncr', 'Chattarpur', array['Chhatturpur']::text[]),
  ('delhi_ncr', 'Hauz Khas', array['hauzkhas']::text[]),
  ('delhi_ncr', 'Dwarka Delhi', array['Dwarka Sector 19']::text[]),
  ('delhi_ncr', 'DLF Phase 4', array['dlf city iv']::text[]),
  ('hyderabad', 'Financial District', array['Nanakaramguda', 'Nanakram Guda', 'Sumadhura Olympus']::text[]),
  ('hyderabad', 'Kondapur', array['Koundpur', 'SMR Vinay Iconia']::text[]),
  ('hyderabad', 'Manikonda', array['Alkapur', 'Alkapoor']::text[]),
  ('hyderabad', 'Gachibowli', array['My Home Vihanga']::text[]),
  ('hyderabad', 'Narsingi', array['Rajapushpa Provincia']::text[]),
  ('hyderabad', 'Nallagandla', array['Nalagandla']::text[]),
  ('bengaluru', 'Indiranagar', array['Tippasandra']::text[]),
  ('bengaluru', 'Kundalahalli', array['Kundanhalli']::text[]),
  ('bengaluru', 'Ramamurthy Nagar', array['Ramamurthi Nagar']::text[]),
  ('bengaluru', 'Brookefield', array['chinnapanna halli']::text[]),
  ('bengaluru', 'Sarjapur Road', array['Doddakannelli']::text[]),
  ('bengaluru', 'Nagarbhavi', array['Naagarabhaavi']::text[]),
  ('bengaluru', 'Bommanahalli', array['Devarachikkana Halli']::text[]),
  ('bengaluru', 'Shanti Nagar', array['Shantinagar']::text[]),
  ('pune', 'Yerwada', array['Yerawada']::text[]),
  ('pune', 'Wanowrie', array['Wanwadi', 'Wanawari']::text[]),
  ('pune', 'Shaniwar Peth', array['शनिवार पेठ']::text[]),
  ('pune', 'Shivajinagar', array['जंगली महाराज रोड']::text[]),
  ('chennai', 'Perungudi', array['perungundi']::text[]),
  ('chennai', 'Tambaram', array['west thambaram']::text[]),
  ('mumbai', 'Kandivali West', array['Kandiwali West']::text[])
), missing as (
  select l.id, array_agg(a.alias order by a.position) as aliases
  from alias_seeds seed
  join private.cities c on c.slug = seed.city
  join private.localities l on l.city_id = c.id and l.name = seed.name
  cross join lateral unnest(seed.aliases) with ordinality a(alias, position)
  where not exists (
    select 1 from unnest(l.aliases) as existing(alias)
    where lower(existing.alias) = lower(a.alias)
  )
  group by l.id
)
update private.localities l
set aliases = l.aliases || missing.aliases
from missing where l.id = missing.id;
