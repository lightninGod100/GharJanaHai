import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const extension = resolve('tools/fb-capture-extension')
const base = 'https://www.facebook.com/groups/current-group/'
const epoch = Math.floor(Date.now() / 1000) - 60
const prefix = 'Available immediately in an owner-managed furnished flat near the main road in Kharadi. '.repeat(2)

async function mount(page: Page, cards: string, stories: object[] = [], storedPosts: object[] = [],
  { url = base, metadata = '', responses = [] as object[] } = {}) {
  await page.route(new URL(url).origin + '/**', route => route.request().url().includes('/api/graphql')
    ? route.fulfill({ json: { data: { stories } } })
    : route.fulfill({ contentType: 'text/html', body: metadata + '<main role="feed">' + cards + '</main>' }))
  await page.goto(url)
  await page.evaluate(({ posts, responses }) => {
    Reflect.set(window, 'chrome', {
      storage: { local: { get: async () => ({ gjhFbCapture: { posts } }), set: async () => undefined } },
      runtime: {
        onMessage: { addListener: (listener: (msg: object) => void) => listener({ type: 'gjh-toggle' }) },
        sendMessage: async (message: object) => {
          Reflect.set(window, 'captured', message)
          return responses.shift() ?? { ok: true, summary: { enqueued: 1, duplicate: 0, errors: 0 } }
        },
      },
    })
  }, { posts: storedPosts, responses })
  await page.addStyleTag({ path: resolve(extension, 'overlay.css') })
  await page.addScriptTag({ path: resolve(extension, 'fb-text-match.js') })
  await page.addScriptTag({ path: resolve(extension, 'fb-main.js') })
  await page.addScriptTag({ path: resolve(extension, 'content.js') })
  if (new URL(url).hostname === 'www.facebook.com') {
    await page.evaluate(() => fetch('/api/graphql/').then(response => response.json()))
  }
}
async function start(page: Page, city = 'Pune') {
  await page.getByRole('button', { name: 'Start' }).click()
  await page.getByRole('button', { name: city, exact: true }).click()
}
async function capture(page: Page, cards: string, stories: object[] = []) {
  await mount(page, cards, stories)
  await start(page)
}
const card = (text: string, links = '') =>
  '<div role="article"><div data-ad-preview="message">' + text + '</div>' + links + '</div>'
const status = (page: Page) => page.getByRole('status')
async function send(page: Page) {
  await page.getByRole('button', { name: 'Send to GJH' }).click()
  return page.evaluate(() => Reflect.get(window, 'captured').posts as Array<{ text: string; url: string; postedAt: string; city: string }>)
}

test('recovers numeric and pfbid GraphQL permalinks with the post group or current group', async ({ page }) => {
  await capture(page, card('Numeric rental') + card('Opaque-looking public permalink'), [
    { creation_time: epoch, post_id: '123456', group: { id: '789' }, message: { text: 'Numeric rental' } },
    { creation_time: epoch, post_id: 'pfbidABC123', id: 'U3Rvcnk6MTIz', message: { text: 'Opaque-looking public permalink' } },
  ])
  await expect(status(page)).toContainText('2 of 2 have links')
  expect(await send(page)).toEqual([
    expect.objectContaining({ url: 'https://www.facebook.com/groups/789/posts/123456/', postedAt: new Date(epoch * 1000).toISOString() }),
    expect.objectContaining({ url: base + 'posts/pfbidABC123/' }),
  ])
})

test('matches expanded text with See less against GraphQL text containing emoji', async ({ page }) => {
  await capture(page, card('Flat for rent in Kharadi <span>See less</span>'), [
    { creation_time: epoch, post_id: '404', message: { text: '\u{1f3e0} Flat for rent in Kharadi \u{1f469}\u200d\u{1f4bb}' } },
  ])
  await expect(status(page)).toContainText('1 of 1 have links')
  expect((await send(page))[0]?.url).toBe(base + 'posts/404/')
})

test('matches See more text by prefix and rejects collisions and generic IDs', async ({ page }) => {
  const ambiguous = prefix.replaceAll('Kharadi', 'Aundh')
  await capture(page, card(prefix + '… See more') + card(ambiguous + '... See more') + card('Generic node rental'), [
    { creation_time: epoch, post_id: '101', message: { text: '\u{1f3e0} ' + prefix + 'Rent is 15000.' } },
    { creation_time: epoch, post_id: '102', message: { text: ambiguous + 'Rent is 18000.' } },
    { creation_time: epoch, post_id: '103', message: { text: ambiguous + 'Rent is 21000.' } },
    { creation_time: epoch, id: 'U3Rvcnk6MzIx', message: { text: 'Generic node rental' } },
  ])
  await expect(status(page)).toContainText('1 of 3 have links')
  await expect(status(page)).toContainText('Some posts are missing source links')
  expect((await send(page)).map(post => post.url)).toEqual([base + 'posts/101/', '', ''])
})

test('extracts group post IDs from single-photo and listing activity links', async ({ page }) => {
  await capture(page,
    card('Single photo one', '<a href="/photo.php?fbid=9001&amp;set=pcb.201">Photo</a>') +
    card('Single photo two', '<a href="/photo/?fbid=9002&amp;set=gm.202">Photo</a>') +
    card('Listing activity', '<a href="/marketplace/item/9003/?multi_permalinks=203">View listing</a>') +
    card('Different group', '<a href="/groups/another-group/?multi_permalinks=204">View post</a>') +
    card('Standalone marketplace listing', '<a href="/marketplace/item/9005/">View listing</a>'))
  await expect(status(page)).toContainText('4 of 5 have links')
  expect((await send(page)).map(post => post.url)).toEqual([
    base + 'posts/201/', base + 'posts/202/', base + 'posts/203/',
    'https://www.facebook.com/groups/another-group/posts/204/', '',
  ])
})

test('allows a previously sent linkless Facebook post to be sent with its recovered URL', async ({ page }) => {
  const text = 'Recaptured flat for rent near Kharadi'
  await capture(page, card(text))
  await expect(status(page)).toContainText('0 of 1 have links')
  expect((await send(page))[0]?.url).toBe('')
  await expect(status(page)).toContainText('0 of 0 have links')

  await page.getByRole('article').evaluate(element => {
    const link = document.createElement('a')
    link.href = '/groups/current-group/posts/301/'
    link.textContent = 'Published today'
    element.append(link)
  })
  await start(page)
  await expect(status(page)).toContainText('1 of 1 have links')
  expect((await send(page))[0]?.url).toBe(base + 'posts/301/')
})

test('withdraws a prefix-derived link when a later GraphQL response makes it ambiguous', async ({ page }) => {
  await capture(page, card(prefix + '… See more'), [
    { creation_time: epoch, post_id: '501', message: { text: prefix + 'Owner asking 18000.' } },
  ])
  await expect(status(page)).toContainText('1 of 1 have links')
  await page.route('https://www.facebook.com/api/graphql/', route => route.fulfill({
    json: { creation_time: epoch, post_id: '502', message: { text: prefix + 'Owner asking 21000.' } },
  }))
  await page.evaluate(() => fetch('/api/graphql/').then(response => response.json()))
  await expect(status(page)).toContainText('0 of 1 have links')
  expect((await send(page))[0]?.url).toBe('')
})

test('shows the city picker without narrow-screen overflow and cancels without starting', async ({ page }) => {
  await page.setViewportSize({ width: 300, height: 650 })
  await mount(page, card('Flat for rent with a balcony'))
  const startButton = page.getByRole('button', { name: 'Start' })
  const pune = page.getByRole('button', { name: 'Pune', exact: true })
  const bengaluru = page.getByRole('button', { name: 'Bengaluru', exact: true })
  const hyderabad = page.getByRole('button', { name: 'Hyderabad', exact: true })
  const newCities = ['Mumbai', 'Chennai', 'Delhi NCR'].map(name => page.getByRole('button', { name, exact: true }))
  const cancel = page.getByRole('button', { name: 'Cancel' })
  await expect(startButton).toBeVisible()
  await expect(pune).toBeHidden()

  await startButton.click()
  await expect(status(page)).toHaveText('Select city to start:')
  await expect(startButton).toBeHidden()
  await expect(pune).toBeFocused()
  await expect(bengaluru).toBeVisible()
  await expect(hyderabad).toBeVisible()
  for (const button of newCities) await expect(button).toBeVisible()
  const region = page.getByRole('region', { name: 'GharJanaHai capture' })
  const buttonRows = await region.locator('.gjh-city-picker button').evaluateAll(buttons =>
    new Set(buttons.map(button => button.getBoundingClientRect().top)).size)
  expect(buttonRows).toBe(2)
  expect(await region.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return bounds.left >= 20 && bounds.right <= window.innerWidth - 20 && element.scrollWidth <= element.clientWidth
  })).toBe(true)
  await cancel.click()

  await expect(startButton).toBeFocused()
  for (const button of [pune, bengaluru, hyderabad, ...newCities, cancel]) await expect(button).toBeHidden()
  // A running capture would harvest this added post.
  await page.getByRole('article').evaluate(element => element.after(element.cloneNode(true)))
  await page.waitForTimeout(500)
  await expect(status(page)).toHaveText('Capture | 0 of 0 have links')
  await expect(page.getByRole('button', { name: 'Send to GJH' })).toBeDisabled()
})

for (const [action, city] of [['Switch to Bengaluru', 'bengaluru'], ['Continue as Pune', 'pune'], ['Cancel', null]] as const) {
  test(`pauses a conflicting city choice until the user selects ${action}`, async ({ page }) => {
    await mount(page, card('Room for rent, available now'), [], [], { metadata: '<h1>Bangalore Flatmates</h1>' })
    await start(page)
    await expect(status(page)).toHaveText('Page looks like Bengaluru')
    await expect(page.getByRole('button', { name: 'Send to GJH' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Switch to Bengaluru' })).toBeFocused()
    if (action === 'Cancel') {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: 'Start' })).toBeFocused()
      await expect(page.getByRole('button', { name: 'Send to GJH' })).toBeDisabled()
    } else {
      await page.getByRole('button', { name: action }).click()
      await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused()
      expect((await send(page)).map(post => post.city)).toEqual([city])
    }
  })
}

for (const metadata of ['<title>PCMC Rentals</title>', '', '<title>PCMC Rentals</title><header><span title="BLR Rentals">Rentals</span></header>']) {
  test(`starts directly with matching, missing or mixed metadata (${metadata || 'none'})`, async ({ page }) => {
    await mount(page, card('Bengaluru room for rent'), [], [], { metadata })
    await start(page)
    await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused()
    await expect(status(page)).toContainText('Pune')
  })
}

for (const subreddit of ['PuneFlat_Flatmates', 'PuneClassifieds']) {
  test(`detects Pune from the r/${subreddit} slug`, async ({ page }) => {
    await mount(page, '', [], [], { url: `https://www.reddit.com/r/${subreddit}/` })
    await start(page, 'Bengaluru')
    await expect(status(page)).toHaveText('Page looks like Pune')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Start' })).toBeFocused()
  })
}

for (const [label, citySlug, subreddit] of [
  ['Hyderabad', 'hyderabad', 'hyderabadrentals'],
  ['Mumbai', 'mumbai', 'mumbairentals'],
  ['Chennai', 'chennai', 'chennairentals'],
  ['Delhi NCR', 'delhi_ncr', 'flatmatesingurgaon'],
] as const) {
  for (const [action, city] of [['Switch to ' + label, citySlug], ['Continue as Pune', 'pune'], ['Cancel', null]] as const) {
    test('handles ' + action + ' after choosing Pune on r/' + subreddit, async ({ page }) => {
      const path = '/r/' + subreddit + '/'
      await mount(page, `<shreddit-post permalink="${path}comments/abc123/room/" post-title="Room for rent">
        <div slot="text-body">Available now</div>
      </shreddit-post>`, [], [], { url: 'https://www.reddit.com' + path })
      await start(page)

      await expect(status(page)).toHaveText('Page looks like ' + label)
      await expect(page.getByRole('button', { name: 'Switch to ' + label })).toBeFocused()
      await expect(page.getByRole('button', { name: 'Continue as Pune' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
      const sendButton = page.getByRole('button', { name: 'Send to GJH' })
      await expect(sendButton).toBeDisabled()

      await page.getByRole('button', { name: action }).click()
      if (city === null) {
        await expect(page.getByRole('button', { name: 'Start' })).toBeFocused()
        await expect(sendButton).toBeDisabled()
      } else {
        await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused()
        expect((await send(page)).map(post => post.city)).toEqual([city])
      }
    })
  }
}

for (const [label, city] of [
  ['Pune', 'pune'], ['Bengaluru', 'bengaluru'], ['Hyderabad', 'hyderabad'],
  ['Mumbai', 'mumbai'], ['Chennai', 'chennai'], ['Delhi NCR', 'delhi_ncr'],
] as const) {
  test('stamps ' + city + ' on captured posts and the sent payload', async ({ page }) => {
    await mount(page, card('Flat for rent with a balcony') + card('Room for rent near the park'))
    await start(page, label)
    await expect(status(page)).toContainText(label)
    await expect(status(page)).toContainText('0 of 2 have links')
    await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused()
    expect((await send(page)).map(post => post.city)).toEqual([city, city])
  })
}

test('corrects a wrong city when capture restarts on the same feed', async ({ page }) => {
  await mount(page, card('Flat for rent with a balcony'))
  await start(page, 'Pune')
  await expect(status(page)).toContainText('Pune')
  await page.getByRole('button', { name: 'Pause' }).click()
  await start(page, 'Bengaluru')
  expect((await send(page)).map(post => post.city)).toEqual(['bengaluru'])
})

test('keeps the city of earlier posts when Bengaluru capture starts', async ({ page }) => {
  const stored = { platform: 'facebook', url: '', postId: '', photos: [], captureGroup: 'pune-group' }
  await mount(page, card('Flat for rent with a balcony'), [], [
    { ...stored, key: 'h:legacy', text: 'Saved before the city picker' },
    { ...stored, key: 'h:pune', text: 'Saved from a Pune group', city: 'pune' },
  ])
  await start(page, 'Bengaluru')
  expect((await send(page)).map(post => post.city)).toEqual(['pune', 'pune', 'bengaluru'])
})

test('attributes a linkless post to the current group and its matching heading', async ({ page }) => {
  await mount(page, card('Linkless rent post'), [], [], {
    metadata: '<h1><a href="/groups/current-group/">Current housing group</a></h1>',
  })
  await start(page)
  expect((await send(page))[0]).toMatchObject({ url: '', group: 'current-group', groupLabel: 'Current housing group' })
})

test('does not attribute posts from the Facebook groups feed', async ({ page }) => {
  await mount(page, card('Linkless feed post'), [], [], {
    url: 'https://www.facebook.com/groups/feed/',
    metadata: '<h1><a href="/groups/feed/">Your feed</a></h1>',
  })
  await start(page)
  const [post] = await send(page)
  expect(post).toMatchObject({ url: '' })
  expect(post).toHaveProperty('group', undefined)
  expect(post).toHaveProperty('groupLabel', undefined)
})

test('ignores a stale group heading after Facebook SPA navigation', async ({ page }) => {
  await mount(page, card('Rental from the new group'), [], [], {
    metadata: '<h1><a href="/groups/current-group/">Old housing group</a></h1>',
  })
  await page.evaluate(() => history.pushState({}, '', '/groups/new-group/'))
  await start(page)
  const [post] = await send(page)
  expect(post).toMatchObject({ url: '', group: 'new-group' })
  expect(post).toHaveProperty('groupLabel', undefined)
})

test('keeps transport failures and discards completed posts after a partial rejection', async ({ page }) => {
  await mount(page, card('First rental offer with room available') + card('Second rental offer with room available'), [], [], {
    responses: [
      { ok: false, status: 503 },
      { ok: true, summary: { enqueued: 1, duplicate: 0, errors: 1 } },
    ],
  })
  await start(page)
  expect(await send(page)).toHaveLength(2)
  await expect(status(page)).toContainText('2 kept for retry')
  expect(await send(page)).toHaveLength(2)
  await expect(status(page)).toContainText('1 rejected')
  await expect(status(page)).toContainText('0 of 0 have links')
  await expect(page.getByRole('button', { name: 'Send to GJH' })).toBeDisabled()
})

test('recaptures identical Facebook text after a post is removed, sent, or cleared', async ({ page }) => {
  const text = 'Owner has a furnished flat for rent near Kharadi'
  const storedUrl = base + 'posts/601/'
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await mount(page, '', [
    { creation_time: epoch, post_id: '601', message: { text } },
    { creation_time: epoch, post_id: '602', message: { text } },
  ], [
    // Stored fallback key for this text, alongside a conflicting GraphQL capture.
    { key: 'h:30ysza', text, url: '', photos: [], captureGroup: 'current-group' },
    { key: storedUrl, url: storedUrl, postId: '601', graphqlLink: true, text, photos: [], captureGroup: 'current-group' },
  ])
  await start(page)
  await expect(status(page)).toContainText('0 of 1 have links')

  const showPost = (id: string) => page.getByRole('feed').evaluate((feed, html) => {
    feed.innerHTML = html
  }, card(text, '<a href="' + base + 'posts/' + id + '/">View post</a>'))
  await showPost('603')
  await expect.poll(async () => ({
    status: await status(page).textContent(),
    errors: errors.map(error => error.message),
  })).toEqual({ status: expect.stringContaining('1 of 1 have links'), errors: [] })
  expect(await send(page)).toMatchObject([{ text, url: base + 'posts/603/' }])
  await expect(status(page)).toContainText('0 of 0 have links')

  await showPost('604')
  await start(page)
  await expect(status(page)).toContainText('1 of 1 have links')
  await page.getByRole('button', { name: 'Pause' }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status(page)).toContainText('0 of 0 have links')

  await start(page)
  await expect(status(page)).toContainText('1 of 1 have links')
  expect(await send(page)).toMatchObject([{ text, url: base + 'posts/604/' }])
  expect(errors).toEqual([])
})
