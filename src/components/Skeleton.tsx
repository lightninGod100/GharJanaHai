import { Fragment, type ReactNode } from 'react'
import { Navbar } from './Navbar'
import './skeleton.css'

export function Bone({ w, kind }: { w: string; kind?: 'chip' | 'pill' }) {
  return <i className={kind ? 'skel-bone skel-' + kind : 'skel-bone'} style={{ width: w }} aria-hidden="true" />
}

export function Repeat({ n, children }: { n: number; children: ReactNode }) {
  return Array.from({ length: n }, (_, index) => <Fragment key={index}>{children}</Fragment>)
}

export function LoadingStatus({ children }: { children: ReactNode }) {
  return <p role="status" className="skel-sr">{children}</p>
}

export function RouteSkeleton() {
  return <div className="skel-route">
    <Navbar surface="app" />
    <LoadingStatus>Loading page…</LoadingStatus>
    <main className="skel-route-content" aria-busy="true">
      <div className="skel-wave" aria-hidden="true"><Bone w="min(18rem, 70%)" /></div>
      <Repeat n={3}><div className="skel-route-block skel-fill skel-wave" aria-hidden="true" /></Repeat>
    </main>
  </div>
}
