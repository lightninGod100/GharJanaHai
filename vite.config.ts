import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_')
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY

  if (url || key) {
    if (!url || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) {
      throw new Error('Use the HTTPS URL of the hosted Supabase project.')
    }

    if (!key?.startsWith('sb_publishable_')) {
      throw new Error('Provide a Supabase publishable key for the browser.')
    }
  }

  return { plugins: [react()] }
})
