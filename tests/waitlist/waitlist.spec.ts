import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { query } from './fixtures'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gharjanahai:disclaimer-v1', '1'))
})

test('an anonymous owner can open the waitlist, correct an invalid phone, and join', async ({ page }) => {
  test.setTimeout(60_000)
  const email = 's7-browser-' + randomUUID() + '@example.invalid'
  try {
    await page.goto('http://127.0.0.1:8788/')
    await page.getByRole('link', { name: 'For Landlords / PG Owners', exact: true }).click()
    await expect(page).toHaveURL(/\/waitlist$/)
    await expect(page.getByRole('heading', { name: 'For Landlords and PG Owners' })).toBeVisible()
    await page.getByLabel('City', { exact: true }).selectOption('Pune')
    await page.getByLabel('Property type', { exact: true }).selectOption('pg')
    await page.getByLabel('Contact by', { exact: true }).selectOption('phone')
    await page.getByLabel('Phone number', { exact: true }).fill('123')
    const rejected = page.waitForResponse((response) =>
      response.url().endsWith('/api/waitlist') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Join waitlist' }).click()
    expect((await rejected).status()).toBe(400)
    await expect(page.getByRole('alert')).toHaveText('Enter a valid email address or phone number.')
    await page.getByLabel('Contact by', { exact: true }).selectOption('email')
    await page.getByLabel('Email', { exact: true }).fill(email)
    const accepted = page.waitForResponse((response) =>
      response.url().endsWith('/api/waitlist') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Join waitlist' }).click()
    expect((await accepted).status()).toBe(200)
    await expect(page.getByRole('status')).toHaveText('You’re on the waitlist.')
  } finally {
    query("delete from private.waitlist where contact='" + email + "'")
  }
})
