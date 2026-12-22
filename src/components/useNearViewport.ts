import { useEffect, useRef, useState } from 'react'

export function useNearViewport() {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const element = ref.current
    if (near || !element) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setNear(true)
        observer.disconnect()
      }
    }, { root: element.closest('#scroller'), rootMargin: '300px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])
  return [ref, near] as const
}
