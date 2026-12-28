update private.ingest_sources
set cadence_minutes = 360
where kind in ('tg_channel', 'portal_search', 'reddit_api')
  and cadence_minutes < 360;
