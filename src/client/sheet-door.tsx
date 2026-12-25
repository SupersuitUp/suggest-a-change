'use client'
// THE SHEET'S DOOR. Every signed-in screen carries the entry, and nearly nobody opens it on a given visit, so the sheet
// (its form, the recorder's screens, the receipt) is its own file: the page is drawn without it, and it is fetched when
// the phone goes quiet, so a tap opens it at once and it still opens later with no connection. The name, the props and
// what a person sees are the sheet's own.
import { useEffect, useRef, useState, type ComponentType } from 'react'
import { useDialog } from './dialog.ts'
import type { SuggestSheet as Real } from './sheet.tsx'
import { stringsFor } from './words.ts'

type Props = Parameters<typeof Real>[0]
let Sheet: ComponentType<Props> | null = null
let asking: Promise<void> | null = null

/** Fetches the sheet's code, once. A failed fetch is forgotten, so the next ask tries again. */
export function prepareSheet(): Promise<void> {
  if (Sheet) return Promise.resolve()
  asking ??= import('./sheet.tsx').then((m) => { Sheet = m.SuggestSheet }).catch((e) => { asking = null; throw e })
  return asking
}

/** Fetches it once the page has settled. Called by whatever is mounted on every screen (the entry, the news). */
export function useSheetWhenQuiet() {
  useEffect(() => {
    if (Sheet) return
    const go = () => { void prepareSheet().catch(() => {}) }
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(go, { timeout: 8000 })
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(go, 2500)
    return () => clearTimeout(id)
  }, [])
}

export function SuggestSheet(props: Props) {
  const [ready, setReady] = useState(Sheet !== null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (ready) return
    let live = true
    prepareSheet().then(() => { if (live) setReady(true) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [ready, tries])
  if (ready && Sheet) return <Sheet {...props} />
  return failed ? <CannotOpen {...props} onAgain={() => { setFailed(false); setTries((n) => n + 1) }} /> : null
}

function CannotOpen({ adapters, onClose, onAgain }: Props & { onAgain: () => void }) {
  const S = stringsFor(adapters.words)
  const box = useRef<HTMLDivElement>(null)
  useDialog(box, onClose)
  return (
    <div className="sac-backdrop" data-suggest-sheet="">
      <div ref={box} className="sac-sheet" role="dialog" aria-modal="true" aria-label={S.entry} tabIndex={-1}>
        <p role="alert">{S.cannotOpen}</p>
        <div className="sac-row">
          <button type="button" className="sac-button sac-primary" onClick={onAgain}>{S.retry}</button>
          {onClose ? <button type="button" className="sac-button" onClick={onClose}>{S.close}</button> : null}
        </div>
      </div>
    </div>
  )
}
