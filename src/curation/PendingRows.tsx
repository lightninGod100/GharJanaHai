import { Bone, Repeat } from '../components/Skeleton'

export function PendingRows({ count }: { count: number }) {
  return <Repeat n={count}><div className="curation-incomplete skel-wave" aria-hidden="true">
    <strong><Bone w="min(220px, 75%)" /></strong><div><Bone w="min(120px, 50%)" /></div>
  </div></Repeat>
}
