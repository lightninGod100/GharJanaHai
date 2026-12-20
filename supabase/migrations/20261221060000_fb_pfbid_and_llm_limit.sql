create or replace function private.usable_post_url(p_url text)
returns boolean
language sql
immutable
set search_path to ''
as $function$
 select coalesce(p_url~*'(?x)^https://(
   (www\.)?facebook\.com/(groups/[a-z0-9._-]+/|[a-z0-9._-]+/)?(posts|permalink)/([0-9]+|pfbid[a-z0-9]+)
   | (www\.)?reddit\.com/r/[a-z0-9_]+/comments/[a-z0-9]+(/[a-z0-9_-]+)?
   | t\.me/(?![sc]/)[a-z0-9_]+/[0-9]+
   | (www\.)?flatmate\.in/(?!flats-for-rent-in-pune/?$)(
       (flat|flatmate|room|pg|listing|detail|property)[^[:space:]?#]* | [^[:space:]?#]+/[0-9]+
     )
   | (www\.)?nobroker\.in/property/[^[:space:]?#]+/detail
   | (www\.)?magicbricks\.com/propertyDetails/[^[:space:]?#]+
   | (www\.)?nextflat\.in/(listing|flats)/[a-z0-9_-]+
   | (www\.)?whatsapp\.com/channel/[a-z0-9_-]+(/[0-9]+)?
   | (www\.)?zolostays\.com/[^[:space:]?#]{4,}
   | (www\.)?stanzaliving\.com/[^[:space:]?#]{4,}
 )/?$',false)
$function$;

update private.ai_settings set ingest_llm_limit = 1000 where singleton;
