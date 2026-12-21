import { randomUUID } from 'node:crypto'
import { testService } from '../import/fixtures'
import { query } from '../waitlist/fixtures'

export const source = 'https://www.magicbricks.com/propertyDetails/Test-FOR-Rent-Pune&id=4d423836343436333337'
export const destination = 'https://www.magicbricks.com/test-project-pdpid-4d4235303232343535'

export function reviewFixture(group = 'Review fixture') {
  const id = randomUUID()
  const title = group + ' ' + id
  query(`with listing as (
    insert into private.listings (id, locality_id, point, title, category, source_kind, precision, state, expires_at, is_test)
    select '${id}', locality_id, point, '${title}', 'flat', 'curated', precision, 'published', now() + interval '1 hour', true
    from private.listings where state = 'published' and not is_demo limit 1 returning id
  ) insert into private.contact_paths (listing_id, kind, source_url, verified_at)
    select id, 'source_url', '${source}', now() from listing`)
  return {
    id, title,
    report: (reason = 'different_destination', finalUrl = destination) => testService().rpc('record_listing_review_observations', {
      p_observations: [{ listing_id: id, source_url: source, reason, final_url: finalUrl }],
    }),
    addUserReport(kind: 'claim' | 'taken') {
      const reportId = randomUUID()
      query(`insert into private.listing_reports (id, listing_id, kind, reason)
        values ('${reportId}', '${id}', '${kind}', 'Synthetic ${kind} note')`)
      return reportId
    },
    remove: () => query<{ state: string }>(`delete from private.listings where id = '${id}' and is_test and title = '${title}' returning state`),
  }
}
