import { type SyntheticEvent, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import './disclaimer-modal.css'

const storageKey = 'gharjanahai:disclaimer-v1'

function hasAcknowledgedDisclaimer() {
  try {
    return localStorage.getItem(storageKey) === '1'
  } catch {
    return false
  }
}

export function DisclaimerModal() {
  const { pathname } = useLocation()
  const [acknowledged, setAcknowledged] = useState(hasAcknowledgedDisclaimer)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const shouldShow = !acknowledged && !['/choose', '/auth/callback', '/terms', '/privacy'].includes(pathname.replace(/\/+$/, ''))

  useEffect(() => {
    const dialog = dialogRef.current
    if (shouldShow && dialog && !dialog.open) {
      dialog.showModal()
      continueRef.current?.focus()
    }
  }, [shouldShow])

  function acknowledge(event: SyntheticEvent) {
    event.preventDefault()
    try {
      localStorage.setItem(storageKey, '1')
    } catch {
      // The dialog can still be dismissed when storage is unavailable.
    }
    dialogRef.current?.close()
    setAcknowledged(true)
  }

  if (!shouldShow) return null

  return (
    <dialog ref={dialogRef} className="ghj-disclaimer" aria-labelledby="ghj-disclaimer-title" onCancel={(e) => e.preventDefault()}>
      <form method="dialog" onSubmit={acknowledge}>
        <p className="ghj-disclaimer-eyebrow">Before you browse</p>
        <h2 id="ghj-disclaimer-title">GharJanaHai is an aggregator, not a broker</h2>
        <ul>
          <li><strong>All listings in one place:</strong> We aggregate public rental, PG, and flatmate posts so you can compare costs and jump to the original post.</li>
          <li><strong>No bookings or payments:</strong> We never book homes, collect money, or act as a broker or agent.</li>
          <li><strong>Verify independently:</strong> We don’t own, verify, or guarantee any listing and are not responsible for third-party posts, accuracy, or transactions. Always visit in person and verify ownership before paying anything.</li>
        </ul>
        <p className="ghj-disclaimer-note">Owners or portals can request instant removal of any listing.</p>
        <button ref={continueRef} type="submit" className="ghj-disclaimer-continue">I understand, continue</button>
      </form>
    </dialog>
  )
}
