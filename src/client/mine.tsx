'use client'
// MY SUGGESTIONS: everything this person has sent, newest first, each with its status in plain words.
// Only what is still open shows by default; the fixed and closed ones are one counted tap away (the owner, 2026-12-03).
// Each list draws a page at a time (50 by default) with a "Show N more" under it, and each card names its issue once.
// A report still on the phone is listed too (as "On this phone"), with the app's refusal and a Try again
// when it gave one. Only this signed-in account's reports are shown; another person's waiting reports
// on the same phone are not.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Adapters, EmptyProps } from './adapters.ts'
import { SuggestionDetail } from './detail.tsx'
import { LazySuggestSheet } from './lazy-sheet.tsx'
import type { Summary } from './reports.ts'
import { useRuntime, useTick } from './runtime.ts'
import { moved, onSeen } from './seen.ts'
import { dropCache, isRefusal, mineCacheKey, pruneOnes, readCache, useClearOnSignOut, writeCache } from './view-cache.ts'
import { Toasts } from './toast.tsx'
import { currentStatus, END } from '../contract.mjs'
import { statusMeaning, statusWords, stringsFor } from './words.ts'

type Row = Summary & { error?: string }

/** How many rows a list draws before its "Show N more". */
export const PAGE_SIZE = 50
/** Fixed, declined or otherwise closed: these wait behind the one tap. */
const isClosed = (status: string) => (END as readonly string[]).includes(currentStatus(status))

export function MySuggestions({ adapters, onOpen, pageSize = PAGE_SIZE, onSuggest, where }: {
  adapters: Adapters; onOpen?(id: string): void; pageSize?: number
  /** The empty list's one button. With it the app opens the sheet its own way; without it the sheet opens here. */
  onSuggest?(): void
  /** Where a suggestion sent from the empty list says it came from. Defaults to this screen, by its title and path. */
  where?: { screen: string; route: string }
}) {
  const S = stringsFor(adapters.words)
  const page = Math.max(1, Math.floor(pageSize) || PAGE_SIZE)
  // Which list is drawn, and how many rows of each: a periodic reload keeps both; another account starts over.
  const [closedView, setClosedView] = useState(false)
  const [shown, setShownAll] = useState({ open: page, closed: page })
  const owner = adapters.words.owner
  const { rt, who } = useRuntime(adapters)
  const tick = useTick(rt)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [bad, setBad] = useState('')
  const [updating, setUpdating] = useState(false)
  // Reports that moved to a telling status since the person last opened them: their rows say New.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())

  // Another account (or none) shows nothing of the last one's rows.
  const loads = useRef(0)
  // What the app last said (or the phone kept of it) for this account; null until either is known.
  const known = useRef<Summary[] | null>(null)
  // The first answer after mount ends "Updating"; later periodic reloads refresh quietly.
  const answered = useRef(false)
  useClearOnSignOut(rt, who, adapters.words.app)
  useEffect(() => { loads.current++; known.current = null; answered.current = false; setRows(null); setOpen(null); setBad(''); setUpdating(false); setFresh(new Set()); setClosedView(false); setShownAll({ open: page, closed: page }) }, [rt])
  // Leaving the screen retires every load and recount still running, as a new account does: none may set state after.
  useEffect(() => () => { loads.current++ }, [])

  const recount = useCallback(async () => {
    if (!rt || !known.current) return
    const mine_ = loads.current
    const m = await moved(rt.store, { app: adapters.words.app, account: rt.who.account }, known.current)
    if (mine_ === loads.current) setFresh(new Set(m.map((x) => x.id)))
  }, [adapters.words.app, rt])
  useEffect(() => onSeen(() => { void recount() }), [recount])

  const load = useCallback(async () => {
    if (!rt) return
    // Only the newest load may paint: one still running for the account just replaced must not draw its rows.
    const mine_ = ++loads.current
    const key = mineCacheKey({ app: adapters.words.app, account: rt.who.account })
    const paint = (theirs: Summary[], local: Awaited<ReturnType<typeof rt.waiting>>) => {
      const waiting = new Map(local.map((l) => [l.id, l]))
      // A report the app already lists keeps its own status; one still on the phone is listed as on the phone.
      const phone: Row[] = local.filter((l) => !l.onlyFollowUp && !theirs.some((t) => t.id === l.id)).map((l) => ({ id: l.id, status: 'on-phone', at: l.at, ...(l.words ? { words: l.words } : {}), ...(l.error ? { error: l.error } : {}) }))
      setRows([...theirs.map((t) => ({ ...t, ...(waiting.get(t.id)?.error ? { error: waiting.get(t.id)!.error } : {}) })), ...phone].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)))
    }
    // Draw at once from what the phone already holds, then ask the app.
    if (known.current === null) {
      const saved = await readCache<Summary[]>(rt.store, key)
      if (mine_ !== loads.current) return
      if (Array.isArray(saved)) known.current = saved
    }
    if (known.current !== null) {
      const local = await rt.waiting()
      if (mine_ !== loads.current) return
      paint(known.current, local)
      if (!answered.current) setUpdating(true)
    }
    let theirs: Summary[] | null = null
    let refused = false
    try { theirs = await adapters.store.mine() } catch (e) { theirs = null; refused = isRefusal(e) }
    // The answer belongs to whoever asked. If the signed-in account is no longer that one, nothing is kept or drawn.
    let now: { account: string } | null = null
    try { now = await adapters.identity() } catch { now = null }
    const local = await rt.waiting()
    if (mine_ !== loads.current) return
    if (!now || now.account !== rt.who.account) return
    answered.current = true
    setUpdating(false)
    if (theirs) {
      known.current = theirs
      void writeCache(rt.store, key, theirs)
      void pruneOnes(rt.store, { app: adapters.words.app, account: rt.who.account }, theirs.map((t) => t.id))
      setBad('')
      paint(theirs, local)
      void recount()
    } else if (refused) {
      // The app said no: what the phone held is no longer this person's to see.
      known.current = null
      void dropCache(rt.store, key)
      setBad(S.couldNotLoadMine)
      paint([], local)
    } else if (known.current !== null) {
      setBad(S.offlineShowingSaved)
      paint(known.current, local)
    } else {
      setBad(S.couldNotLoadMine)
      paint([], local)
    }
  }, [adapters, rt, recount, S.couldNotLoadMine, S.offlineShowingSaved])
  useEffect(() => { void load() }, [load, tick])

  if (who === null) return <p role="alert">{S.signedOutMine}</p>
  if (open && !onOpen) {
    return (
      <section className="sac-mine">
        <button type="button" className="sac-button" onClick={() => setOpen(null)}>{S.back}</button>
        <SuggestionDetail adapters={adapters} id={open} />
      </section>
    )
  }
  const openRows = (rows ?? []).filter((r) => !isClosed(r.status))
  const closedRows = (rows ?? []).filter((r) => isClosed(r.status))
  const key = closedView ? 'closed' : 'open'
  const list = closedView ? closedRows : openRows
  const limit = shown[key]
  /** A card's meaning line, naming its issue when the status's own words do not, so the number is said once, inside it. */
  const rowMeaning = (r: Row) => {
    const m = statusMeaning(r.status, owner, r.issue)
    const n = (r.issue as { number?: unknown } | undefined)?.number
    return m && Number.isInteger(n) && !m.includes(`#${n}`) ? S.withIssue(m, n as number) : m
  }
  const Empty = adapters.parts?.Empty ?? OwnEmpty
  const suggest = () => (onSuggest ? onSuggest() : setSuggesting(true))
  return (
    <section className="sac-mine" aria-labelledby="sac-mine-title">
      <h2 id="sac-mine-title" className="sac-title">{S.mineTitle}</h2>
      {bad ? <p role="alert" className="sac-error">{bad}</p> : null}
      {updating ? <p role="status" className="sac-muted" data-updating="">{S.updating}</p> : null}
      {rows === null ? <Waiting said={S.loading} /> : rows.length === 0 ? (bad ? null : <Empty title={S.mineEmptyTitle} line={S.mineEmpty} action={{ label: S.mineEmptyAction, onClick: suggest }} />) : list.length === 0 ? <p>{closedView ? S.mineNoneClosed : S.mineNoneOpen}</p> : (
        <ul className="sac-list">
          {list.slice(0, limit).map((r) => {
            const preview = typeof r.words === 'string' ? r.words : typeof r.title === 'string' ? r.title : ''
            return (
              <li key={r.id} className="sac-row" data-status={currentStatus(r.status)}>
                <button type="button" className="sac-row-button" onClick={() => (onOpen ? onOpen(r.id) : setOpen(r.id))}>
                  {fresh.has(r.id) ? <span className="sac-new" data-new="">{S.newMark}</span> : null}
                  {preview ? <span className="sac-row-words">{preview}</span> : null}
                  <span className="sac-row-status">{statusWords(r.status, owner)}</span>
                  <span className="sac-muted">{rowMeaning(r)}</span>
                </button>
                {r.error ? (
                  <>
                    <p role="alert" className="sac-error">{r.error}</p>
                    {rt ? <button type="button" className="sac-button" onClick={() => void rt.retry(r.id)}>{S.retry}</button> : null}
                  </>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      {list.length > limit ? (
        <button type="button" className="sac-button sac-more" data-show-more="" onClick={() => setShownAll((s) => ({ ...s, [key]: s[key] + page }))}>{S.showMore(Math.min(page, list.length - limit))}</button>
      ) : null}
      {rows && rows.length && (closedView || closedRows.length) ? (
        <button type="button" className="sac-button sac-switch" data-show-closed={closedView ? undefined : ''} data-show-open={closedView ? '' : undefined} onClick={() => setClosedView((v) => !v)}>
          {!closedView && closedRows.some((r) => fresh.has(r.id)) ? <span className="sac-new" data-new="" aria-hidden="true">{S.newMark}</span> : null}
          {closedView ? S.openToggle(openRows.length) : S.closedToggle(closedRows.length)}
        </button>
      ) : null}
      {suggesting ? (
        <LazySuggestSheet adapters={adapters} where={where ?? { screen: S.mineTitle, route: typeof location === 'undefined' ? '' : location.pathname }}
          onClose={() => { setSuggesting(false); void load() }} onMine={() => { setSuggesting(false); void load() }} />
      ) : null}
      <Toasts />
    </section>
  )
}

/** The list before it answers: the shape of three cards, so nothing jumps when they land. The word is for a screen reader. */
function Waiting({ said }: { said: string }) {
  return (
    <div className="sac-wait">
      <span className="sac-sr" role="status">{said}</span>
      {[0, 1, 2].map((i) => <span key={i} className="sac-wait-card" aria-hidden="true"><i /><i /><i /></span>)}
    </div>
  )
}

/** The module's own empty state: a mark, a heading, one line and one button. An app's `parts.Empty` replaces it. */
function OwnEmpty({ title, line, action }: EmptyProps) {
  return (
    <div className="sac-empty" data-empty-page="">
      <span className="sac-empty-mark" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /><path d="M9 11h6M9 14.5h3.5" /></svg>
      </span>
      <h3 className="sac-empty-title">{title}</h3>
      <p className="sac-muted">{line}</p>
      <button type="button" className="sac-button sac-primary" onClick={action.onClick}>{action.label}</button>
    </div>
  )
}
