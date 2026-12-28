import { useEffect, useRef, useState } from 'react'

export function useHomeCarousel(total: number) {
  const track = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [layout, setLayout] = useState({ per: 4, stride: 0 })

  useEffect(() => {
    const element = track.current
    if (!element || !total) return

    const update = () => {
      const first = element.firstElementChild
      if (!first) return
      const width = first.getBoundingClientRect().width
      const gap = parseFloat(getComputedStyle(element).gap)
      setLayout({ per: Math.round((element.clientWidth + gap) / (width + gap)), stride: width + gap })
    }

    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [total])

  const max = Math.max(0, total - layout.per)
  const current = Math.min(index, max)
  const step = (direction: number) =>
    setIndex(previous => Math.min(max, Math.max(0, Math.min(previous, max) + direction)))
  const transform = `translateX(-${Math.round(current * layout.stride)}px)`

  return { track, current, max, per: layout.per, step, transform }
}
