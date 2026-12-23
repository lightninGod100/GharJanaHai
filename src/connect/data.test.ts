import { afterEach, expect, it, vi } from 'vitest'
import { photoURL } from './data'

vi.mock('../supabase', () => ({
  supabase: { storage: { from: (bucket: string) => ({
    getPublicUrl: (key: string) => ({ data: { publicUrl: 'https://backend.example/storage/v1/object/public/' + bucket + '/' + key } }),
  }) } },
}))

afterEach(() => vi.unstubAllEnvs())

it('resolves an R2 photo using the default public bucket', () => {
  vi.stubEnv('VITE_R2_PUBLIC_URL', '')
  expect(photoURL('r2/listing/uuid/hash.jpg')).toBe('https://pub-996ff7810abf4a57a6893e89ca856681.r2.dev/listing/uuid/hash.jpg')
})

it('uses the configured R2 origin while preserving legacy Supabase URLs', () => {
  vi.stubEnv('VITE_R2_PUBLIC_URL', 'https://photos.example///')
  expect(photoURL('r2//listing/uuid/hash.jpg')).toBe('https://photos.example/listing/uuid/hash.jpg')
  expect(photoURL('listing/uuid/thumb-hash.jpg')).toBe('https://backend.example/storage/v1/object/public/tenant-listing-photos/listing/uuid/thumb-hash.jpg')
})
