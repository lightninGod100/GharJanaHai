import { useId, type ReactNode } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'

export function Card({ title, total, controls, children, resetKey }: {
  title: string; total: string; controls?: ReactNode; children: ReactNode; resetKey?: string
}) {
  const id = useId()
  return <section className="analytics-card" aria-labelledby={id}>
    <header className="analytics-card-head">
      <div><h2 id={id}>{title}</h2><p>{total}</p></div>{controls}
    </header>
    <ErrorBoundary variant="inline" resetKey={resetKey} message="Could not display this section.">{children}</ErrorBoundary>
  </section>
}
