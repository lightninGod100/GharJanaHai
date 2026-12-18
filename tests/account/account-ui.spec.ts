import { expect, test } from '@playwright/test'
import { loadEnv } from 'vite'

const backendUrl = loadEnv('development', process.cwd(), 'VITE_SUPABASE_').VITE_SUPABASE_URL
if (!backendUrl) throw new Error('VITE_SUPABASE_URL is required for the account UI test.')
const backend = new URL(backendUrl)
const sessionKey = `sb-${backend.hostname.split('.')[0]}-auth-token`

for (const viewport of [{ width: 1440, height: 900 }, { width: 820, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Account at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('saves preferences and requires explicit confirmation to delete', async ({ page }) => {
      const user = { id: '01000000-0000-4000-8000-000000000001', role: 'authenticated', email: 'asha@example.invalid' }
      const exp = Math.floor(Date.now() / 1000) + 3600
      const claims = Buffer.from(JSON.stringify({ sub: user.id, exp })).toString('base64url')
      const session = {
        access_token: `eyJhbGciOiJIUzI1NiJ9.${claims}.bG9jYWw`, refresh_token: 'local',
        expires_at: exp, expires_in: 3600, token_type: 'bearer', user,
      }
      await page.addInitScript(({ sessionKey, session }) => {
        localStorage.setItem(sessionKey, JSON.stringify(session))
        localStorage.setItem('gharjanahai:disclaimer-v1', '1')
      }, { sessionKey, session })

      let profile = {
        full_name: 'Asha', email: user.email, avatar_url: null, provider: 'google',
        default_city: 'Pune', phone: null as string | null, gender: null as string | null, created_at: '2026-12-01T00:00:00Z', last_sign_in_at: null,
      }
      let deletions = 0
      await page.route(`${backend.origin}/**`, async route => {
        switch (new URL(route.request().url()).pathname.split('/').pop()) {
          case 'user': return route.fulfill({ json: user })
          case 'logout': return route.fulfill({ status: 204 })
          case 'get_my_account': return route.fulfill({
            json: { profile, counts: { saved_leads: 3, posted_rooms: 2, flat_searches: 1, import_drafts: 4 } },
          })
          case 'update_my_profile': {
            const body = route.request().postDataJSON()
            expect(body).toEqual({ p_full_name: 'Asha Rao', p_default_city: 'Mumbai', p_phone: '+91 98765 43210', p_gender: 'woman' })
            profile = { ...profile, full_name: body.p_full_name, default_city: body.p_default_city, phone: body.p_phone, gender: body.p_gender }
            return route.fulfill({ json: profile })
          }
          case 'delete-account':
            expect(route.request().method()).toBe('POST')
            deletions++
            return route.fulfill({ json: { ok: true } })
          default: return route.fulfill({ json: [] })
        }
      })

      await page.goto('/account')
      await expect(page.getByRole('heading', { name: 'Account & settings' })).toBeVisible()
      await expect(page.getByText('Google sign-in')).toBeVisible()
      await expect(page.locator('main').getByText(user.email)).toBeVisible()
      await expect(page.getByLabel('Display name')).toHaveValue('Asha')
      await expect(page.getByLabel('Preferred city')).toHaveValue('Pune')
      await page.getByLabel('Display name').fill('Asha Rao')
      await page.getByLabel('Preferred city').selectOption('Mumbai')
      await page.getByLabel('Phone number').fill('  +91 98765 43210  ')
      await page.getByLabel('Gender').selectOption('woman')
      await page.getByRole('button', { name: 'Save changes' }).click()
      await expect(page.getByRole('status')).toHaveText('Changes saved')
      await expect(page.locator('main').getByRole('link', { name: /Saved listings/ })).toHaveAttribute('href', '/hunt')

      await page.reload()
      await expect(page.getByLabel('Phone number')).toHaveValue('+91 98765 43210')
      await expect(page.getByLabel('Gender')).toHaveValue('woman')
      const deleteButton = page.getByRole('button', { name: 'Delete account', exact: true })
      await deleteButton.click()
      await expect(page.getByLabel('Type DELETE to confirm')).toBeFocused()
      await page.getByRole('button', { name: 'Cancel' }).click()
      await expect(deleteButton).toBeFocused()
      await deleteButton.click()
      const confirm = page.getByRole('button', { name: 'Permanently delete account' })
      await expect(confirm).toBeDisabled()
      await page.getByLabel('Type DELETE to confirm').fill('delete')
      await expect(confirm).toBeDisabled()
      await page.getByLabel('Type DELETE to confirm').fill('DELETE')
      await expect(confirm).toBeEnabled()
      expect(deletions).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
      await confirm.click()
      await expect(page).toHaveURL('/')
      expect(deletions).toBe(1)
      expect(await page.evaluate(key => localStorage.getItem(key), sessionKey)).toBeNull()
    })
  })
}
