import { expect, test, type Page } from '@playwright/test'
import { loadEnv } from 'vite'
import type { Detail } from '../../src/discover/catalog'

const backend = new URL(loadEnv('development', process.cwd(), 'VITE_SUPABASE_').VITE_SUPABASE_URL!)
const sessionKey = `sb-${backend.hostname.split('.')[0]}-auth-token`
const id = '01000000-0000-4000-8000-000000000001'
const user = { id, role: 'authenticated', email: 'rail-test@example.invalid' }
const navbar = '.ghj-nav-root .o1-inner'
const brand = '.ghj-nav-root .o1-brand'
const listing: Detail = {
  id, kind: 'vacancy', title: 'Rail test listing', category: 'room', locality: 'Baner',
  point: [73.8, 18.53], precision: 'approx_area', rent_inr: null, rent_basis: null, charges: [],
  thumbnail_key: null, cost_complete: false, is_demo: false, is_broker: null,
  contact_kind: 'source_url', source_access: null, source_url: 'https://example.invalid/listing',
  bhk: null, pg_sharing: null, gender: null, furnishing: null, available_on: null, diet: null,
  no_smoking: null, no_alcohol: null, attached_washroom: null, vibe: null,
  posted_at: null, bumped_at: null, last_confirmed_at: null,
}

const publicRoutes = [
  ['/', '.hero.wrap'],
  ['/buddies', '.buddies-rail'],
  ['/faq', '.ed-page-frame'],
  ['/support', '.ed-page-frame'],
  ['/terms', '.ed-page-frame'],
  ['/privacy', '.ed-page-frame'],
  ['/waitlist', '.ed-page-frame'],
  ['/404', '.ed-page-frame'],
  ['/auth/callback', '.auth-page-root .stage'],
  [`/listing/${id}`, '.detail-page-root .fp'],
  [`/place/${id}`, '.detail-page-root .fp'],
  ['/listing/unavailable', '.detail-page-root .fp'],
] as const

const privateRoutes = [
  ['/post', '.c2-wrap'],
  ['/post-search', '.post-search-root .wrap'],
  ['/account', '.astra-workspace'],
  ['/analytics', '.analytics-rail'],
  ['/hunt', '.hunt-page-root > main.wrap'],
  [`/hunt/${id}`, '.hunt-page-root > main.wrap'],
  ['/requests', '.requests-page'],
  ['/import', '.n2-shell'],
  ['/curator', '.curation-shell'],
  ['/curator/intake', '.n2-shell'],
] as const

async function readRail(page: Page, selector: string) {
  const rail = page.locator(selector)
  await expect(rail).toBeVisible()
  return rail.evaluate(element => {
    const { left, right, width, top, bottom, height } = element.getBoundingClientRect()
    const { paddingLeft, paddingRight } = getComputedStyle(element)
    return { left, right, width, top, bottom, height, paddingLeft, paddingRight }
  })
}

function expectEdges(actual: { left: number; right: number }, expected: { left: number; right: number }) {
  expect(Math.abs(actual.left - expected.left), 'left edge').toBeLessThanOrEqual(1)
  expect(Math.abs(actual.right - expected.right), 'right edge').toBeLessThanOrEqual(1)
}

type VerticalBounds = Pick<Awaited<ReturnType<typeof readRail>>, 'top' | 'bottom' | 'height'>

function expectVerticalBounds(actual: VerticalBounds, expected: VerticalBounds, element: string) {
  for (const edge of ['top', 'bottom', 'height'] as const) {
    expect(Math.abs(actual[edge] - expected[edge]), `${element} ${edge}`).toBeLessThanOrEqual(1)
  }
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`rail at ${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport })

    const navHeight = viewport.width <= 768 ? 60 : 74
    const errors = new WeakMap<Page, string[]>()

    test.beforeEach(async ({ page }) => {
      const messages: string[] = []
      errors.set(page, messages)
      page.on('pageerror', error => messages.push(error.message))
      await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
      await page.route(`${backend.origin}/**`, async route => {
        switch (new URL(route.request().url()).pathname.split('/').pop()) {
          case 'user': return route.fulfill({ json: user })
          case 'is_dev_user':
          case 'curation_role': return route.fulfill({ json: true })
          case 'get_my_account': return route.fulfill({
            json: {
              profile: { full_name: 'Rail Test', email: user.email, provider: 'google' },
              counts: { saved_leads: 0, posted_rooms: 0, flat_searches: 0, import_drafts: 0 },
            },
          })
          case 'listing_detail': {
            const { kind } = route.request().postDataJSON().p_ref
            return route.fulfill({ json: { ...listing, kind, category: kind === 'place' ? 'pg' : 'room' } })
          }
          case 'discover': return route.fulfill({ json: { cards: [], pins: [], next_cursor: null, pins_truncated: false } })
          case 'listing_photos': return route.fulfill({ json: {} })
          case 'dev_channel_roi': return route.fulfill({ json: { generated_at: null, channels: [], rows: [] } })
          case 'list_curation_v2': return route.fulfill({
            json: { items: [], next_cursor: null, counts: { filtered_total: 0 }, available_flags: [] },
          })
          case 'curator_incomplete_ingest':
          case 'dev_listing_report_queue': return route.fulfill({
            json: { items: [], filtered_total: 0, available_cities: [], available_flags: [] },
          })
          case 'list_search_buddies_page': return route.fulfill({ json: { items: [], total: 0, next_cursor: null } })
          case 'list_search_buddies':
          case 'my_listings':
          case 'my_search_buddies':
          case 'list_hunt':
          case 'list_imports':
          case 'tenant_localities': return route.fulfill({ json: [] })
          default: return route.fulfill({ json: null })
        }
      })
    })

    test.afterEach(({ page }) => {
      expect(errors.get(page)).toEqual([])
    })

    for (const [path, selector] of [...publicRoutes, ...privateRoutes]) {
      test(path, async ({ page }) => {
        await page.goto('/')
        const baseline = await readRail(page, '.hero.wrap')
        const homeNav = await readRail(page, navbar)
        const homeBrand = await readRail(page, brand)
        expectEdges(homeNav, baseline)
        expectVerticalBounds(homeNav, { top: 0, bottom: navHeight, height: navHeight }, 'Homepage navbar')

        if (privateRoutes.some(([privatePath]) => privatePath === path)) {
          const exp = Math.floor(Date.now() / 1000) + 3600
          const claims = Buffer.from(JSON.stringify({ sub: id, exp })).toString('base64url')
          await page.addInitScript(({ sessionKey, user, claims, exp }) => {
            localStorage.setItem(sessionKey, JSON.stringify({
              access_token: `eyJhbGciOiJIUzI1NiJ9.${claims}.bG9jYWw`,
              refresh_token: 'local', expires_at: exp, expires_in: 3600, token_type: 'bearer', user,
            }))
          }, { sessionKey, user, claims, exp })
        }

        if (path !== '/') await page.goto(path)
        const content = await readRail(page, selector)
        const nav = await readRail(page, navbar)
        expectVerticalBounds(nav, homeNav, 'navbar')
        expectVerticalBounds(await readRail(page, brand), homeBrand, 'brand')
        expectEdges(nav, baseline)
        expectEdges(content, nav)
        expect([content.paddingLeft, content.paddingRight]).toEqual(['0px', '0px'])
        if (path === '/terms' || path === '/privacy') {
          const prose = await readRail(page, '.ed-page-legal')
          expect(Math.abs(prose.left - nav.left)).toBeLessThanOrEqual(1)
          expect(prose.width).toBeLessThanOrEqual(content.width)
          if (viewport.width === 1440) expect(prose.width).toBeLessThan(content.width)
        }
        if (path.endsWith(id) && (path.startsWith('/listing/') || path.startsWith('/place/'))) {
          await expect(page.getByRole('heading', { name: /Rail test listing/ })).toBeVisible()
          expectEdges(await readRail(page, '.detail-page-root .crumbbar'), nav)
        }
        await expectNoOverflow(page)
      })
    }

    test('/explore keeps its wider rail', async ({ page }) => {
      await page.goto('/')
      const baseline = await readRail(page, '.hero.wrap')
      const homeNav = await readRail(page, navbar)
      const homeBrand = await readRail(page, brand)
      await page.goto('/explore')
      const explore = await readRail(page, `.explore-page ${navbar}`)
      expectVerticalBounds(explore, homeNav, 'Explore navbar')
      expectVerticalBounds(await readRail(page, `.explore-page ${brand}`), homeBrand, 'Explore brand')
      expect(explore.width).toBeCloseTo(viewport.width <= 760 ? viewport.width - 56 : Math.min(viewport.width * 0.92, 1380), 0)
      if (viewport.width === 1440) expect(explore.width).toBeGreaterThan(baseline.width)
      await expectNoOverflow(page)
    })

    test('static crash brand bar aligns with the Homepage', async ({ page }) => {
      await page.goto('/')
      const homeNav = await readRail(page, navbar)
      const homeBrand = await readRail(page, brand)
      await page.route('**/src/pages/Faq.tsx*', route => route.abort())
      await page.goto('/faq')
      expectVerticalBounds(await readRail(page, '.gjh-err-brand-bar'), homeNav, 'crash bar')
      expectVerticalBounds(await readRail(page, '.gjh-err-brand'), homeBrand, 'crash brand')
    })

    test('route loading skeleton', async ({ page }) => {
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      await page.route(/\/src\/pages\/Faq\.tsx(?:\?|$)/, async route => {
        await gate
        await route.continue()
      })
      try {
        await page.goto('/faq', { waitUntil: 'commit' })
        const content = await readRail(page, '.skel-route-content')
        const nav = await readRail(page, navbar)
        expectEdges(content, nav)
        expectVerticalBounds(nav, { top: 0, bottom: navHeight, height: navHeight }, 'skeleton navbar')
        expect([content.paddingLeft, content.paddingRight]).toEqual(['0px', '0px'])
        await expectNoOverflow(page)
      } finally {
        release()
      }
    })
  })
}

