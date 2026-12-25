'use client'
// THE SHEET, FETCHED AFTER THE FIRST PAINT. The sheet is the largest part of this module and a person sees it only after
// a tap, so an app's first load must not carry it. It is fetched as soon as the first screen has been drawn, never on the
// tap, because the same sheet opens from a screen that broke. When it cannot be fetched (a phone that lost its
// connection, a file a new release replaced), a plain box still takes the words and queues them in the outbox.
import { useEffect, useId, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { newReportId, sanitizeRoute, validateReport } from '../contract.mjs'
import { useDialog } from './dialog.ts'
import { draftKey } from './drafts.ts'
import { queueReport } from './reports.ts'
import { useRuntime } from './runtime.ts'
import type { SuggestSheet } from './sheet.tsx'
import { effectiveCeilings, stringsFor } from './words.ts'

type SheetProps = ComponentProps<typeof SuggestSheet>
type Sheet = ComponentType<SheetProps>
type Load = () => Promise<Sheet>

const fromFile: Load = async () => (await import('./sheet.tsx')).SuggestSheet
let load: Load = fromFile
let have: Sheet | null = null
let coming: Promise<Sheet> | null = null

/** Fetches the sheet once. A fetch that failed is forgotten, so the next call tries again. */
export function loadSheet(): Promise<Sheet> {
  coming ??= load().then((s) => (have = s), (e) => { coming = null; throw e })
  return coming
}

/** For tests: how the sheet is fetched (nothing = the real file), with whatever was fetched before forgotten. */
export function setSheetLoader(next: Load = fromFile) { load = next; have = null; coming = null }

/** Fetches the sheet once the screen that mounted this has been drawn and the browser is idle. */
export function usePreloadSheet() {
  useEffect(() => {
    if (have) return
    const go = () => { loadSheet().catch(() => {}) }
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(go, { timeout: 2000 })
      return () => cancelIdleCallback(id)
    }
    const t = setTimeout(go, 200) // Safari has no requestIdleCallback
    return () => clearTimeout(t)
  }, [])
}

/** `<SuggestSheet>` with the same props, for a host that keeps it out of its first load. */
export function LazySuggestSheet(props: SheetProps) {
  const [Ready, setReady] = useState<Sheet | null>(() => have)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  // What was typed into the plain box goes along when Try again brings the whole sheet.
  const typed = useRef<string | null>(null)
  useEffect(() => {
    if (Ready) return
    let live = true
    loadSheet().then((s) => { if (live) setReady(() => s) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [Ready, tries])
  if (Ready) return <Ready {...props} initial={typed.current === null ? props.initial : { ...props.initial, happened: typed.current }} />
  return failed ? <PlainReport {...props} onRetry={(words) => { typed.current = words; setTries((n) => n + 1) }} /> : <Waiting {...props} />
}

function Waiting({ adapters, onClose }: SheetProps) {
  const S = stringsFor(adapters.words)
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialog(box, onClose)
  return (
    <div className="sac-backdrop" data-suggest-sheet="">
      <div ref={box} className="sac-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy="true" tabIndex={-1}>
        <header className="sac-header">
          <h2 id={titleId} className="sac-title">{S.sheetTitle}</h2>
          {onClose ? <button type="button" className="sac-button sac-close" onClick={onClose}>{S.close}</button> : null}
        </header>
        <p role="status">{S.loading}</p>
      </div>
    </div>
  )
}

/** The way to report that needs nothing more from the network: the words, the screen and the app's version. It never
 *  touches the draft the sheet keeps, so nothing saved there is lost or sent by it. */
function PlainReport({ adapters, where, initial, onClose, onRetry }: SheetProps & { onRetry(words: string): void }) {
  const S = stringsFor(adapters.words)
  const { rt, who } = useRuntime(adapters)
  const box = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [words, setWords] = useState(initial?.happened ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState(false)
  useDialog(box, onClose)
  async function send() {
    if (!rt || !who || !words.trim() || busy) return
    setBusy(true); setError('')
    const report = {
      id: newReportId(), kind: initial?.kind ?? 'change', words: words.trim(), voice: [], media: [],
      ...(adapters.about ? { app: Object.fromEntries(Object.entries(adapters.about).filter(([k]) => k !== 'version')) } : {}),
      who: { member: who.account, role: who.role },
      where: { screen: where.screen, route: sanitizeRoute(where.route) },
      diagnostics: adapters.about?.version ? { appVersion: adapters.about.version } : {},
    }
    try {
      if (validateReport(report, { ceilings: effectiveCeilings(adapters.limits) }).length) { setError(S.overLimit); return }
      // The draft key says whose write this is, which the outbox needs to send it. The draft itself has another report id,
      // so it is neither marked as sent nor cleared.
      await queueReport({ store: rt.store, outbox: rt.outbox, report, parts: [], draft: draftKey({ app: adapters.words.app, account: who.account }), ...(adapters.phone?.now ? { now: adapters.phone.now } : {}) })
      setKept(true)
      void rt.drain()
    } catch { setError(S.plainNotKept) } finally { setBusy(false) }
  }
  return (
    <div className="sac-backdrop" data-suggest-sheet="">
      <div ref={box} className="sac-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-sac-plain="">
        <header className="sac-header">
          <h2 id={titleId} className="sac-title">{S.sheetTitle}</h2>
          {onClose ? <button type="button" className="sac-button sac-close" onClick={onClose}>{S.close}</button> : null}
        </header>
        {who === null ? <p role="alert">{S.signedOut}</p> : kept ? <p role="status">{S.plainKept}</p> : (
          <form className="sac-form" onSubmit={(e) => { e.preventDefault(); void send() }}>
            <p>{S.plainWhy}</p>
            <textarea className="sac-input" aria-label={S.sayItLabel} rows={6} value={words} onChange={(e) => setWords(e.target.value)} />
            {error ? <p role="alert" className="sac-error">{error}</p> : null}
            <div className="sac-actions">
              <button type="submit" className="sac-button sac-primary" disabled={!rt || !who || !words.trim() || busy}>{S.send}</button>
              <button type="button" className="sac-button" onClick={() => onRetry(words)}>{S.retry}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
