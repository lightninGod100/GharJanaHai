
import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { auth, devRef } from '../import/fixtures'
import { query } from '../waitlist/fixtures'

test.use({ timezoneId: 'UTC' })

for (const kind of ['Room', 'Buddy'] as const) {
  test(`${kind} posts can be filtered by city and IST date, sorted, and unpublished or republished`, async ({ page }) => {
    const { session } = await auth('CURATOR')
    const prefix = `[Test] Toggle ${randomUUID()}`
    const fixtures = [
      { id: randomUUID(), title: `${prefix} older`, city: 'pune', createdAt: '2001-04-04T18:31:00Z' },
      { id: randomUUID(), title: `${prefix} newer`, city: 'pune', createdAt: '2001-04-05T18:29:00Z' },
      { id: randomUUID(), title: `${prefix} other day`, city: 'pune', createdAt: '2001-04-05T18:30:00Z' },
      { id: randomUUID(), title: `${prefix} other city`, city: 'mumbai', createdAt: '2001-04-05T09:00:00Z' },
    ] as const
    const values = fixtures.map(f => `('${f.id}'::uuid,'${f.title}','${f.city}','${f.createdAt}'::timestamptz)`).join(',')
    const room = kind === 'Room'
    const table = room ? 'private.listings' : 'private.search_buddies'
    const live = room ? 'Published' : 'Active'
    const hidden = room ? 'Unpublished' : 'Closed'

    await page.addInitScript(({ key, session }) => {
      localStorage.setItem(key, JSON.stringify(session))
      localStorage.setItem('gharjanahai:disclaimer-v1', '1')
    }, { key: `sb-${devRef}-auth-token`, session })
    try {
      query(room ? `
        insert into private.listings (id, owner_id, title, locality_id, point, category, source_kind,
          precision, state, first_seen_at, posted_at, last_confirmed_at, expires_at)
        select f.id, '${session.user.id}', f.title, loc.id, loc.point, 'room', 'tenant',
          'approx_area', 'published', f.created_at, f.created_at, now(), now() + interval '1 day'
        from (values ${values}) as f(id,title,city,created_at)
        cross join lateral (
          select l.id, extensions.st_setsrid(extensions.st_makepoint(73.78,18.55),4326) as point
          from private.localities l join private.cities c on l.city_id = c.id
          where c.slug = f.city limit 1
        ) loc
      ` : `
        insert into private.search_buddies (id, owner_id, city_slug, display_name, role_blurb, preferred_areas,
          move_in, contact_channel, contact_handle, state, created_at, expires_at)
        select f.id, '${session.user.id}', f.city, f.title, 'House hunting', array['Near work'],
          'Soon', 'telegram', 'toggle_fixture', 'active', f.created_at, now() + interval '1 day'
        from (values ${values}) as f(id,title,city,created_at)
      `)
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/curator?status=${kind.toLowerCase()}_posts&city=pune`)
      const region = page.getByRole('region', { name: `${kind} posts`, exact: true })
      const cards = region.getByRole('article').filter({ hasText: prefix })
      const titles = cards.locator('header strong')
      const city = page.getByRole('combobox', { name: 'City', exact: true })
      const date = page.getByLabel('Date', { exact: true })
      const sort = page.getByRole('combobox', { name: 'Sort by date', exact: true })
      const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

      await expect(city).toHaveValue('pune')
      await expect(city.getByRole('option')).toHaveCount(7)
      await expect(titles).toHaveText([fixtures[2].title, fixtures[1].title, fixtures[0].title])
      await expect(page.locator('.curation-toolbar')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      expect(await noOverflow()).toBe(0)
      await date.fill('2001-04-05')
      await expect(titles).toHaveText([fixtures[1].title, fixtures[0].title])
      await sort.selectOption('asc')
      await expect(titles).toHaveText([fixtures[0].title, fixtures[1].title])
      await sort.selectOption('desc')
      await expect(titles).toHaveText([fixtures[1].title, fixtures[0].title])

      await city.selectOption('mumbai')
      await expect(page).toHaveURL(/city=mumbai/)
      await expect(titles).toHaveText([fixtures[3].title])
      await date.fill('2001-04-04')
      await expect(region.getByText('No posts match these filters.')).toBeVisible()
      await page.getByRole('button', { name: 'Clear date' }).click()
      await expect(date).toHaveValue('')
      await expect(titles).toHaveText([fixtures[3].title])

      await page.setViewportSize({ width: 390, height: 844 })
      expect(await noOverflow()).toBe(0)
      const card = cards.filter({ hasText: fixtures[3].title })
      await card.getByRole('button', { name: 'Unpublish', exact: true }).click()
      await expect(card.getByText(hidden, { exact: true })).toBeVisible()
      await card.getByRole('button', { name: 'Publish', exact: true }).click()
      await expect(card.getByText(live, { exact: true })).toBeVisible()
      await expect(card.getByRole('button', { name: 'Unpublish', exact: true })).toBeVisible()
    } finally {
      query(`delete from ${table} where id in (${fixtures.map(f => `'${f.id}'`).join(',')})`)
    }
  })
}
