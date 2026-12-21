create table private.rentmeup_archive (
  source text not null check (source = 'rentmeup'),
  external_id text not null check (external_id ~ '^[1-9][0-9]*$'),
  city text not null check (city = 'bangalore'),
  canonical_url text not null,
  title text not null,
  raw_description text not null,
  rent_inr integer,
  address jsonb not null,
  latitude double precision,
  longitude double precision,
  posted_at timestamptz,
  photo_urls text[] not null,
  json_ld jsonb not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (source, external_id)
);

alter table private.rentmeup_archive enable row level security;
revoke all on table private.rentmeup_archive from public, anon, authenticated, service_role;
-- The CLI's hosted Postgres connection owns the archive and performs the one-time upsert.
