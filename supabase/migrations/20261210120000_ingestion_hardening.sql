create or replace function private.usable_post_url(p_url text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(p_url~*'^https://((www\.)?facebook\.com/(groups/[a-z0-9._-]+/|[a-z0-9._-]+/)?(posts|permalink)/[0-9]+|(www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?|t\.me/[a-z0-9_]+/[0-9]+)/?$',false)
$$;

-- Approximate locality centers. PostGIS points take longitude first.
insert into private.localities (city_id,name,representative_point)
select c.id,l.name,extensions.st_setsrid(extensions.st_makepoint(l.longitude,l.latitude),4326)
from private.cities c
cross join (values
 ('Balewadi',73.7683,18.5839),
 ('Aundh',73.8073,18.5590),
 ('Punawale',73.7400,18.6330),
 ('Dhanori',73.8920,18.5805),
 ('Someshwarwadi',73.8040,18.5409),
 ('Keshav Nagar',73.9440,18.5370),
 ('NIBM',73.8940,18.4657),
 ('Koregaon Park',73.8931,18.5379),
 ('Kothrud',73.8077,18.5074),
 ('Erandwane',73.8290,18.5100),
 ('Karve Nagar',73.8210,18.4897),
 ('Narhe',73.8240,18.4484),
 ('Sadashiv Peth',73.8457,18.5067),
 ('Bavdhan',73.7764,18.5071),
 ('Warje',73.8009,18.4824),
 ('Pimple Saudagar',73.7976,18.5985),
 ('Viman Nagar',73.9143,18.5679),
 ('Hadapsar',73.9274,18.4967),
 ('Magarpatta',73.9272,18.5144),
 ('Wagholi',73.9831,18.5808)
) l(name,longitude,latitude)
where c.slug='pune'
on conflict (city_id,name) do nothing;
