-- private.visible_vacancies calls public.is_dev_user() since 20261221110000.
-- Functions inside a view are checked against the querying role, so
-- ingest_check_item (owned by gjh_ingest_writer) failed with 42501 and every
-- Telegram/MagicBricks/RentMeUp pull stored nothing. With no auth.uid() in
-- ingest, is_dev_user() returns false, so test listings stay hidden.
grant execute on function public.is_dev_user() to gjh_ingest_writer;
