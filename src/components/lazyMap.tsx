import { lazy, Suspense, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'

export function lazyMap<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  fallback: ReactNode,
) {
  return function LazyMap(props: Props) {
    // React caches lazy rejections. A boundary retry remounts this wrapper with a fresh loader.
    const [Map] = useState(() => lazy(load))
    return <Suspense fallback={fallback}><Map {...props} /></Suspense>
  }
}
