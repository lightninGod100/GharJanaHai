import type { Session } from '@supabase/supabase-js'
import { expect, type Page } from '@playwright/test'
import { devRef } from '../hunt/fixtures'

export async function completeGoogleSignIn(page: Page, session: Session) {
  const callback = new URL('/auth/callback', page.url()).href
  await page.addInitScript(({ callback, key, session }) => {
    if (location.href === callback) localStorage.setItem(key, JSON.stringify(session))
  }, { callback, key: `sb-${devRef}-auth-token`, session })

  // Exercise the app's Google handoff with a real session from hosted Dev Auth.
  await page.route(`https://${devRef}.supabase.co/auth/v1/authorize?**`, async route => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('provider')).toBe('google')
    expect(params.get('redirect_to')).toBe(callback)
    await route.fulfill({ status: 302, headers: { location: callback } })
  }, { times: 1 })

  await page.getByRole('dialog', { name: 'Log in or sign up' })
    .getByRole('button', { name: 'Continue with Google' }).click()
}
