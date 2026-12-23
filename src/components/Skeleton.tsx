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

export function ExploreRouteSkeleton() {
  return <div className="skel-route skel-explore">
    <Navbar surface="app" />
    <LoadingStatus>Loading listings…</LoadingStatus>
    <div className="skel-explore-strip" aria-hidden="true">
      <div className="skel-explore-filters skel-wave">
        <Bone w="230px" kind="pill" />
        <Repeat n={3}><Bone w="96px" kind="pill" /></Repeat>
      </div>
    </div>
    <main className="skel-explore-content" aria-busy="true">
      <div className="skel-explore-heading skel-wave" aria-hidden="true">
        <Bone w="144px" />
        <Bone w="min(240px, 80%)" />
        <Bone w="164px" />
        <Bone w="min(640px, 95%)" />
      </div>
      <div className="skel-explore-grid" aria-hidden="true">
        <Repeat n={8}><div className="skel-explore-card skel-wave" aria-hidden="true">
          <div className="skel-explore-photo skel-fill" />
          <div className="skel-explore-body">
            <Bone w="82px" />
            <Bone w="78%" />
            <Bone w="96px" kind="chip" />
            <div className="skel-explore-ledger">
              <div><Bone w="68%" /><span className="skel-t">Rent + monthly charges</span></div>
              <div><Bone w="56%" /><span className="skel-t">Due at signing</span></div>
            </div>
            <Bone w="112px" kind="pill" />
          </div>
        </div></Repeat>
      </div>
    </main>
  </div>
}
