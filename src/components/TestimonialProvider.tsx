import { createContext, lazy, Suspense, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'

const Modal = lazy(() => import('./TestimonialModal'))
export type OpenTestimonial = (focusOnClose?: HTMLElement | null) => void
const TestimonialContext = createContext<OpenTestimonial>(() => {})

export function useTestimonialModal() {
  return useContext(TestimonialContext)
}

export function TestimonialProvider({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation()
  const key = pathname + search
  const modal = useRef<{ open: OpenTestimonial }>(null)
  const pending = useRef(false)
  const [request, setRequest] = useState<{key: string; target?: HTMLElement | null} | null>(null)
  const open = useCallback<OpenTestimonial>(target => {
    if (modal.current) modal.current.open(target)
    else { pending.current = true; setRequest({key, target}) }
  }, [key])
  const attach = useCallback((instance: {open: OpenTestimonial} | null) => {
    modal.current = instance
    if (instance && request && pending.current) {
      pending.current = false
      instance.open(request.target)
    }
  }, [request])
  if (request && request.key !== key) setRequest(null)

  return <TestimonialContext.Provider value={open}>
    {children}
    {request && <Suspense fallback={null}><Modal ref={attach} /></Suspense>}
  </TestimonialContext.Provider>
}
