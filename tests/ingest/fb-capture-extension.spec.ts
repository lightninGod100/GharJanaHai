import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const extension = resolve('tools/fb-capture-extension')
const base = 'https://www.facebook.com/groups/current-group/'
const epoch = Math.floor(Date.now() / 1000) - 60
const prefix = 'Available immediately in an owner-managed furnished flat near the main road in Kharadi. '.repeat(2)

async function capture(page: Page, cards: string, stories: object[] = []) {
  await page.route('https://www.facebook.com/**', route => route.request().url().includes('/api/graphql')
    ? route.fulfill({ json: { data: { stories } } })
    : route.fulfill({ contentType: 'text/html', body: '<main role="feed">' + cards + '</main>' }))
  await page.goto(base)
  await page.evaluate(() => {
    Reflect.set(window, 'chrome', {
      storage: { local: { get: async () => ({}), set: async () => undefined } },
      runtime: {
        onMessage: { addListener: (listener: (msg: object) => void) => listener({ type: 'gjh-toggle' }) },
        sendMessage: async (message: object) => {
          Reflect.set(window, 'captured', message)
          return { ok: true, summary: { enqueued: 1, duplicate: 0, errors: 0 } }
        },
      },
    })
  })
  await page.addScriptTag({ path: resolve(extension, 'fb-text-match.js') })
  await page.addScriptTag({ path: resolve(extension, 'fb-main.js') })
  await page.addScriptTag({ path: resolve(extension, 'content.js') })
  await page.evaluate(() => fetch('/api/graphql/').then(response => response.json()))
  await page.getByRole('button', { name: 'Start' }).click()
}
const card = (text: string, links = '') =>
  '<div role="article"><div data-ad-preview="message">' + text + '</div>' + links + '</div>'
const status = (page: Page) => page.getByRole('status')
async function send(page: Page) {
  await page.getByRole('button', { name: 'Send to GJH' }).click()
  return page.evaluate(() => Reflect.get(window, 'captured').posts as Array<{ text: string; url: string; postedAt: string }>)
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
  await page.getByRole('button', { name: 'Start' }).click()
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
