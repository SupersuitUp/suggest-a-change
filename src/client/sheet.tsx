'use client'
// THE SHEET (design section 2): kind, say it, show it, what goes with it, send. Phone first. The kind is one
// small menu and saying it is one big box for every kind, broken included: the box is what takes the space,
// so a person sees first that they will be heard out (the operator, 2026-10-19). Everything
// typed is saved as it is typed, every recording as it is made, and nothing leaves the phone except
// through the outbox, so a closed app loses nothing. A voice note alone is a whole report.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { isAcceptedMedia, sanitizeRoute, typeForFile, validateReport } from '../contract.mjs'
import type { Adapters, FieldProps, Kind, SheetDestination } from './adapters.ts'
import { destinationWords, whatGoes, type GoesItem } from '../github/compose.ts'
import { validContact } from '../contract.mjs'
import type { Contact } from './adapters.ts'
import { collectContext, contextOff, type ReportContext } from './context.ts'
import { useDialog } from './dialog.ts'
import { DefaultField } from './default-field.tsx'
import { draftKey, loadDraft, saveDraft } from './drafts.ts'
import { recoverTakes } from './recorder.ts'
import { queueReport, type PartRef } from './reports.ts'
import { useReceipt } from './receipt.tsx'
import { useRuntime, useTick } from './runtime.ts'
import { toast, Toasts } from './toast.tsx'
import { effectiveCeilings, lengthWords, phoneType, receiptWords, screenSize, sizeWords, stringsFor } from './words.ts'

export interface SheetInitial { kind?: Kind; happened?: string }
/** `heard` is the host's preview of the words (adapters.hear), kept so a reopened draft still shows it. Never sent. */
export interface Voice { key: string; file: string; ms: number; field: string; heard?: string }
/** What the sheet shows under a note while the host's `hear` works: nothing yet, the words, or a quiet fallback. */
type Heard = { state: 'hearing' } | { state: 'heard'; text: string } | { state: 'later' }
export interface Media { key: string; file: string; name: string; type: string; bytes: number; ms?: number }
type Answers = { happened: string; expected: string; steps: string }
const NO_ANSWERS: Answers = { happened: '', expected: '', steps: '' }
const joinWords = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join('\n\n')
type Diag = 'appVersion' | 'at' | 'screen' | 'device'
// The fields of this sheet. A take cut off by a closed app is routed back by its question id, which names
// the draft (app and account), so only the same account's interrupted take rejoins its draft. The three
// broken questions are gone from the sheet; their ids stay so a take cut off before the change still rejoins.
const OUR_FIELDS = ['words', 'happened', 'expected', 'steps']

const metaKey = (key: string) => `sac-meta:${key}`
const answersKey = (draft: string) => `${draft}#answers`
const tail = (key: string) => Number(key.slice(key.lastIndexOf(':') + 1)) || 0
const highest = (keys: string[]) => keys.reduce((n, k) => Math.max(n, tail(k)), 0)

/** The length of a video in ms, read by the browser's own player; undefined when it cannot be read in time. */
async function playerLength(file: Blob, probeMs: number): Promise<number | undefined> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof document === 'undefined') return undefined
  return new Promise((resolve) => {
    const v = document.createElement('video')
    const url = URL.createObjectURL(file)
    let over = false
    const done = (ms?: number) => { if (over) return; over = true; URL.revokeObjectURL(url); resolve(ms) }
    v.preload = 'metadata'
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : undefined)
    v.onerror = () => done(undefined)
    setTimeout(() => done(undefined), probeMs)
    v.src = url
  })
}

async function fingerprint(blob: Blob): Promise<string | undefined> {
  try {
    const buf = await blob.arrayBuffer()
    const h = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch { return undefined }
}

const extOf = (type: string, name: string) => {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name)
  if (m) return m[1].toLowerCase()
  return (type ?? '').split('/')[1]?.split(';')[0] || 'bin'
}

/** What the sheet shows of a report it has just sent. */
type SentView = { id: string; said: string; thumbs: string[]; files: { file: string; name: string; bytes: number }[] }

// Small line drawings for the three ways to show it. They are not read out: each button's words are its name.
const icon = (d: string) => <svg className="sac-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
const PHOTO = icon('M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5ZM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.5h.01')
const VIDEO = icon('M3.5 7.5A1.5 1.5 0 0 1 5 6h8.5A1.5 1.5 0 0 1 15 7.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5ZM15 10.5l5.5-3v9l-5.5-3')
const SCREEN = icon('M4 5.5h16v10.5H4ZM9 19.5h6M12 16v3.5')

export function SuggestSheet({ adapters, where, onClose, onMine, initial }: { adapters: Adapters; where: { screen: string; route: string }; onClose?: () => void; /** Opens the app's My suggestions; with it, the sheet offers it once a report has arrived. */ onMine?: () => void; initial?: SheetInitial }) {
  const S = stringsFor(adapters.words)
  const Field: React.ComponentType<FieldProps> = adapters.Field ?? DefaultField
  const ceilings = useMemo(() => effectiveCeilings(adapters.limits), [adapters.limits])
  const { rt, who } = useRuntime(adapters)
  const tick = useTick(rt)
  const titleId = useId()
  const box = useRef<HTMLDivElement>(null)
  useDialog(box, onClose)

  const [kind, setKind] = useState<Kind>(initial?.kind ?? 'change')
  // "Report a problem" can open with what went wrong already said: it starts the box.
  const [words, setWords] = useState(initial?.happened ?? '')
  const [voice, setVoice] = useState<Voice[]>([])
  const [heard, setHeard] = useState<Record<string, Heard>>({})
  const [media, setMedia] = useState<Media[]>([])
  const [error, setError] = useState('')
  const [announce, setAnnounce] = useState('')
  const [sent, setSent] = useState<SentView | null>(null)
  const receipt = useReceipt(rt, adapters, sent?.id ?? null)
  const [loaded, setLoaded] = useState(false)
  const [dest, setDest] = useState<SheetDestination | null>(null)
  // Everything shared so it can be fixed, each with why; all on by default, any one can be left out (`choice`).
  const [ctx, setCtx] = useState<ReportContext | null>(null)
  const [contact, setContact] = useState<Contact | null>(null)
  const [choice, setChoice] = useState<Record<string, boolean>>({})
  // The itemized list of what goes, with its tick boxes, is folded until the person opens it: a wall of checkboxes was
  // "a little bit disturbing" (the operator, 2026-10-26). Where it files, and a public repo's warning, are never folded.
  const [open, setOpen] = useState(false)
  // Where it files, asked once when the sheet opens; until it answers (or with none) the one-line note stays.
  useEffect(() => {
    if (!adapters.destination) return
    let live = true
    adapters.destination().then((d) => { if (live) setDest(d && typeof d.repo === 'string' ? d : null) }, () => { if (live) setDest(null) })
    return () => { live = false }
  }, [adapters])
  // What the app turned off, as the list's keys: never collected, never listed, never sent.
  const off = useMemo(() => contextOff(adapters.context), [adapters])
  const offPieces = useMemo(() => new Set(off.map((k) => (k === 'pages' ? 'routes' : k === 'taps' || k === 'errors' ? k : `ctx:${k}`))), [off])
  const contextOptions = useCallback(() => {
    const c = adapters.context
    return typeof c === 'function' ? { extra: c, precise: false, off } : { extra: c?.items ? () => c.items!() : undefined, precise: Boolean(c?.precise), off }
  }, [adapters, off])
  const gather = useCallback(() => collectContext({ identity: who ?? null, where, about: adapters.about, ...contextOptions(), ...(adapters.phone?.now ? { now: adapters.phone.now } : {}) }), [who, where, adapters, contextOptions])
  useEffect(() => {
    if (!who) return
    let live = true
    void gather().then((c) => { if (live) setCtx(c) })
    if (adapters.contact) adapters.contact().then((c) => { if (live) setContact(c && !validContact(c).length ? c : null) }, () => {})
    return () => { live = false }
    // where is an object the host may rebuild each render; the context is gathered once per open and again at Send.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapters, who])
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  // What is on the sheet, kept in step with state so a second take or picture added a moment later counts the first.
  const voiceRef = useRef<Voice[]>([])
  const mediaRef = useRef<Media[]>([])
  const voiceN = useRef(0)
  const mediaN = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const videoInput = useRef<HTMLInputElement>(null)
  const putVoice = (v: Voice[]) => { voiceRef.current = v; setVoice(v) }
  const putMedia = (m: Media[]) => { mediaRef.current = m; setMedia(m) }

  const key = who ? draftKey({ app: adapters.words.app, account: who.account }) : null

  // Put back what an earlier open left behind, and any take the app was closed in the middle of.
  useEffect(() => {
    if (!rt || !key) return
    let live = true
    void (async () => {
      const d = await loadDraft(rt.store, key)
      if (!live) return
      let takes: Voice[] = []
      let metas: Media[] = []
      if (d && !d.queued) {
        for (const k of d.attachments) {
          const m = await rt.store.get<Media | Voice>('kv', metaKey(k))
          if (m && await rt.store.get('blobs', k)) ('field' in m ? takes : metas).push(m as never)
        }
        const a = (await rt.store.get<Answers>('kv', answersKey(key))) ?? NO_ANSWERS
        if (!live) return
        // "Report a problem" opens as broken whatever kind an earlier draft was.
        if (!initial?.kind && (d.kind === 'change' || d.kind === 'broken' || d.kind === 'feedback')) setKind(d.kind)
        // A draft from when broken asked three questions keeps its answers: they join the one box, once.
        const restored = joinWords(d.words, a.happened, a.expected, a.steps)
        setWords((cur) => (restored.includes(cur.trim()) ? restored : joinWords(restored, cur)))
        if (a !== NO_ANSWERS) await rt.store.del('kv', answersKey(key))
        if (restored.trim() || takes.length || metas.length) toast({ id: 'sac-restored', text: S.restored })
      }
      voiceN.current = highest(takes.map((t) => t.key))
      mediaN.current = highest(metas.map((m) => m.key))
      // A take cut off by a closed app is made whole by the recorder; the ones from this sheet's fields rejoin the draft.
      const prefix = `${key}|field:`
      const rescued = await recoverTakes(rt.store, (q) => q.startsWith(prefix) && OUR_FIELDS.includes(q.slice(prefix.length)))
      if (rescued.length) {
        const id = (await saveDraft(rt.store, key, {})).reportId
        for (const t of rescued) {
          const blob = await rt.store.get<Blob>('blobs', t.key)
          if (!blob) continue
          const n = ++voiceN.current
          const k = `voice:${id}:${n}`
          await rt.store.put('blobs', k, blob)
          await rt.store.del('blobs', t.key)
          const v: Voice = { key: k, file: `voice-${n}.${extOf(blob.type, '')}`, ms: t.ms, field: t.questionId.slice(prefix.length) }
          await rt.store.put('kv', metaKey(k), v)
          takes = [...takes, v]
        }
      }
      if (!live) return
      putVoice(takes)
      // Words heard before the sheet was closed are shown again; a note never heard gets the quiet fallback.
      if (adapters.hear) setHeard(Object.fromEntries(takes.map((t) => [t.key, t.heard ? { state: 'heard', text: t.heard } : { state: 'later' }])))
      putMedia(metas)
      setLoaded(true)
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, key])

  // Words are saved as they are typed, a recording as it is made. Writes run one after another.
  useEffect(() => {
    if (!rt || !key || !loaded || sent) return
    const fields = { kind, words, attachments: [...voice.map((v) => v.key), ...media.map((m) => m.key)] }
    chain.current = chain.current.then(async () => {
      await saveDraft(rt.store, key, fields)
    }).catch(() => {})
  }, [rt, key, loaded, sent, kind, words, voice, media])

  const ensureId = useCallback(async () => {
    await chain.current
    return (await saveDraft(rt!.store, key!, {})).reportId
  }, [rt, key])

  // A finished take: kept as a copy under this report, and listed. The transcript is written where it is received.
  const keepTake = useCallback(async (fieldId: string, original: string, blob: Blob, ms: number) => {
    if (!rt || !key) return { refused: S.loading }
    if (ms > ceilings.voiceMs) return { refused: S.voiceTooLong }
    if (voiceRef.current.reduce((n, v) => n + v.ms, 0) + ms > ceilings.voiceTotalMs) return { refused: S.voiceTotalLimit }
    const id = await ensureId()
    const n = ++voiceN.current
    const k = `voice:${id}:${n}`
    await rt.store.put('blobs', k, blob)
    // The copy is the report's; the recorder's own blob goes, so a note is not stored twice.
    if (original && original !== k) await rt.store.del('blobs', original)
    const v: Voice = { key: k, file: `voice-${n}.${extOf(blob.type, '')}`, ms, field: fieldId }
    await rt.store.put('kv', metaKey(k), v)
    putVoice([...voiceRef.current, v])
    setAnnounce(S.voiceNoteKept(voiceRef.current.length))
    if (adapters.hear) void hearTake(v, blob)
    return { audio: k, text: '' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rt, key, ceilings, ensureId, S, adapters.hear])

  // The host's preview of the words, in the background: keeping the note and the field's return never wait on it.
  // A note removed (or sent) while it was being heard stays gone: nothing is drawn and nothing is written back.
  async function hearTake(v: Voice, blob: Blob) {
    const still = () => voiceRef.current.some((x) => x.key === v.key)
    setHeard((h) => ({ ...h, [v.key]: { state: 'hearing' } }))
    let text: string | null = null
    try { text = await adapters.hear!(v.key, blob, v.ms) } catch { text = null }
    if (!still()) return
    const words = typeof text === 'string' ? text.trim() : ''
    setHeard((h) => (v.key in h ? { ...h, [v.key]: words ? { state: 'heard', text: words } : { state: 'later' } } : h))
    if (!words || !rt) return
    const meta = await rt.store.get<Voice>('kv', metaKey(v.key))
    if (!meta || !still()) return
    await rt.store.put('kv', metaKey(v.key), { ...meta, heard: words })
    // Removed in the moment between reading and writing: take the write back.
    if (!still()) await rt.store.del('kv', metaKey(v.key))
  }

  function fieldFor(id: string, label: string, value: string, set: (v: string) => void, opts: { placeholder?: string; multiline?: boolean } = {}) {
    const used = voice.reduce((n, v) => n + v.ms, 0)
    return (
      <Field
        rt={{ store: rt!.store }}
        id={id}
        label={label}
        value={value}
        onChange={set}
        placeholder={opts.placeholder}
        multiline={opts.multiline ?? true}
        persist={false}
        startTake={adapters.startTake}
        labels={{ holdToTalk: S.holdToTalk, stopTalking: S.stopTalking, micDenied: S.micDenied, voiceUnavailable: S.voiceUnavailable, voiceTotalLimit: S.voiceTotalLimit }}
        scope={key ?? undefined}
        maxMs={Math.min(ceilings.voiceMs, Math.max(0, ceilings.voiceTotalMs - used))}
        upload={(k, blob, ms) => keepTake(id, k, blob, ms)}
      />
    )
  }

  async function lengthOf(file: Blob) {
    return adapters.phone?.videoLength ? adapters.phone.videoLength(file) : playerLength(file, adapters.phone?.probeMs ?? 3000)
  }

  async function addMedia(files: File[], what: 'image' | 'video') {
    if (!rt) return
    setError('')
    const id = await ensureId()
    const limit = what === 'image' ? ceilings.images : ceilings.videos
    for (const f of files) {
      const name = f.name || what
      // The browser's type, or (a HEIC from an iPhone can come with none) the one the extension names.
      const type = typeForFile(f.type, f.name)
      if (type.startsWith(`${what}/`) && !isAcceptedMedia(type)) { setError(S.notAccepted(name)); continue }
      if (!type.startsWith(`${what}/`)) { setError(what === 'image' ? S.notPicture(name) : S.notVideo(name)); continue }
      if (mediaRef.current.filter((m) => m.type.startsWith(`${what}/`)).length >= limit) { setError(what === 'image' ? S.upToImages(ceilings.images) : S.oneVideoOnly); break }
      const ceiling = what === 'image' ? ceilings.imageBytes : ceilings.videoBytes
      if (f.size > ceiling) { setError(S.overSize(name, Math.round(ceiling / 2 ** 20))); continue }
      let ms: number | undefined
      if (what === 'video') {
        ms = await lengthOf(f)
        if (ms == null) { setError(S.videoUnreadable(name)); continue }
        if (ms > ceilings.videoMs) { setError(S.videoTooLong(name, Math.round(ceilings.videoMs / 1000))); continue }
      }
      const n = ++mediaN.current
      const k = `att:${id}:${n}`
      const m: Media = { key: k, file: `${what}-${n}.${extOf(type, f.name)}`, name, type, bytes: f.size, ...(ms != null ? { ms } : {}) }
      await rt.store.put('blobs', k, f)
      await rt.store.put('kv', metaKey(k), m)
      putMedia([...mediaRef.current, m])
    }
  }

  async function takeScreenshot() {
    try {
      const blob = await adapters.snapshot!()
      await addMedia([new File([blob], 'screenshot.png', { type: blob.type || 'image/png' })], 'image')
    } catch { setError(S.screenshotFailed) }
  }

  async function removeMedia(m: Media) {
    putMedia(mediaRef.current.filter((x) => x.key !== m.key))
    // Said with the change the person sees, never after the phone's database has caught up.
    setAnnounce(S.attachmentRemoved(m.name))
    await rt?.store.del('blobs', m.key)
    await rt?.store.del('kv', metaKey(m.key))
  }
  async function removeVoice(v: Voice) {
    putVoice(voiceRef.current.filter((x) => x.key !== v.key))
    setHeard((h) => { const { [v.key]: _gone, ...rest } = h; return rest })
    setAnnounce(S.voiceNoteRemoved)
    await rt?.store.del('blobs', v.key)
    await rt?.store.del('kv', metaKey(v.key))
  }

  // What goes with it: the contract's four diagnostics, always sent, with no switches. Whoever reads the report
  // needs the device, the time and the screen to act on it, so leaving one out only ever cost a round trip.
  // The sheet says so in one small FYI line rather than a section to configure.
  const avail = ([
    { name: 'appVersion', label: S.diagAppVersion, value: adapters.about?.version },
    { name: 'at', label: S.diagAt, value: new Date(adapters.phone?.now?.() ?? Date.now()).toISOString() },
    { name: 'screen', label: S.diagScreen, value: screenSize() },
    { name: 'device', label: S.diagDevice, value: adapters.device ? adapters.device() : phoneType() },
  ] as { name: Diag; label: string; value: string | undefined }[]).filter((d): d is { name: Diag; label: string; value: string } => Boolean(d.value))
    // A diagnostic whose context item the app turned off is not said, listed or sent either.
    .filter((d) => !offPieces.has(({ device: 'ctx:device', screen: 'ctx:screen', at: 'ctx:time' } as Record<string, string>)[d.name] ?? ''))
  const lineParts = [`this screen (${where.screen}, ${sanitizeRoute(where.route)})`, ...avail.map((d) => d.label)]
  const summary = `${S.goesTo(adapters.words.owner)} ${S.includes(lineParts)}`
  // With a destination, the one line becomes the list of exactly what the issue will carry, built by the same function
  // the issue is written from (`whatGoes`), so the list and the issue cannot drift. It follows the draft as it changes.
  // Every row of the list, whether or not there is a destination; optional rows carry a tick box.
  const rows = whatGoes({
    kind, words, voice: voice.map((v) => ({ file: v.file, ms: v.ms })), media: media.map((m) => ({ file: m.file, type: m.type, bytes: m.bytes })),
    where: { screen: where.screen, route: sanitizeRoute(where.route) },
    diagnostics: Object.fromEntries(avail.map((d) => [d.name, d.value])),
    appName: adapters.about?.app ?? adapters.words.app,
    ...(dest?.name ? { filerName: dest.name } : {}),
    ...(ctx ? { context: ctx } : {}),
    ...(contact ? { who: { contact } } : {}),
  }, dest ?? { repo: '', public: false, account: '', attaches: true })
  const isOn = (key: string, fallback = true) => !offPieces.has(key) && (choice[key] ?? rows.find((r) => r.key === key)?.on ?? fallback)
  const goes = dest ? rows : null
  const destWords = dest ? destinationWords(dest) : null
  const optionalRow = (g: GoesItem) => (
    <li key={g.key} data-goes={g.key} className="sac-goes-opt">
      <label>
        <input type="checkbox" checked={isOn(g.key)} onChange={(e) => setChoice((c) => ({ ...c, [g.key]: e.target.checked }))} />{' '}
        <span className="sac-goes-label">{g.text}</span>{g.value ? <>: <span className="sac-goes-value">{g.value}</span></> : null}{' '}
        <span className="sac-muted sac-goes-why">({g.why}{g.reason ? `; off by default because ${g.reason}` : ''})</span>
      </label>
    </li>
  )

  // What the fold's toggle counts: everything that will go, the always rows plus each ticked one.
  const goingCount = (list: GoesItem[]) => list.filter((g) => !g.optional || isOn(g.key)).length
  const foldId = `${titleId}-fold`
  const foldToggle = (label: string) => (
    <button type="button" className="sac-button sac-fold" aria-expanded={open} aria-controls={foldId} data-sac-fold="" onClick={() => setOpen((o) => !o)}>
      <span className="sac-fold-mark" aria-hidden="true" />{label}
    </button>
  )

  const hasAnything = Boolean(words.trim() || voice.length || media.length)

  async function send() {
    if (!rt || !who || !key || !hasAnything) return
    setError('')
    await chain.current
    const d = await saveDraft(rt.store, key, { kind, words, attachments: [...voice.map((v) => v.key), ...media.map((m) => m.key)] })
    // What was left out never leaves the phone: the context gathered again now (the trail has grown), minus every row
    // the person unticked, and the diagnostics those rows stand for.
    const fresh = await gather()
    const keep = { ...fresh, items: fresh.items.filter((i) => isOn(`ctx:${i.key}`)), routes: isOn('routes') ? fresh.routes : [], taps: isOn('taps') ? fresh.taps : [], errors: isOn('errors') ? fresh.errors : [] }
    const leftOut: Record<string, Diag> = { 'ctx:device': 'device', 'ctx:screen': 'screen', 'ctx:time': 'at' }
    const diagnostics: Record<string, string> = {}
    for (const x of avail) if (!Object.entries(leftOut).some(([k, d]) => d === x.name && !isOn(k))) diagnostics[x.name] = x.value
    const reach = contact && isOn('contact') ? contact : null
    const report: Record<string, unknown> & { id: string } = {
      id: d.reportId,
      kind,
      ...(adapters.about ? { app: Object.fromEntries(Object.entries(adapters.about).filter(([k]) => k !== 'version')) } : {}),
      who: { member: who.account, role: who.role, ...(reach ? { contact: reach } : {}) },
      context: keep,
      words: words.trim(),
      voice: voice.map((v) => ({ file: v.file, ms: v.ms, field: v.field })),
      media: await Promise.all(media.map(async (m) => {
        const blob = await rt.store.get<Blob>('blobs', m.key)
        const sha = blob ? await fingerprint(blob) : undefined
        return { file: m.file, type: m.type, bytes: m.bytes, ...(m.ms != null ? { ms: m.ms } : {}), ...(sha ? { sha256: sha } : {}) }
      })),
      where: { screen: where.screen, route: sanitizeRoute(where.route) },
      diagnostics,
    }
    // The checks above already speak in plain words; if the contract still objects, say so without its wording.
    if (validateReport(report, { ceilings }).length) { setError(S.overLimit); return }
    const partRefs: PartRef[] = [
      ...voice.map((v) => ({ file: v.file, part: 0, blob: v.key })),
      ...media.map((m) => ({ file: m.file, part: 0, blob: m.key })),
    ]
    await queueReport({ store: rt.store, outbox: rt.outbox, report, parts: partRefs, draft: key, ...(adapters.phone?.now ? { now: adapters.phone.now } : {}) })
    // The outbox drops a picture's bytes once it is sent, so the small pictures the sheet shows are taken first.
    const thumbs: string[] = []
    for (const m of media.filter((x) => x.type.startsWith('image/')).slice(0, 3)) {
      const blob = await rt.store.get<Blob>('blobs', m.key)
      if (blob && typeof URL.createObjectURL === 'function') try { thumbs.push(URL.createObjectURL(blob)) } catch { /* the words alone are shown */ }
    }
    const said = words.trim() || voice.map((v) => { const h = heard[v.key]; return h?.state === 'heard' ? h.text : '' }).filter(Boolean).join(' ')
    for (const v of voice) await rt.store.del('kv', metaKey(v.key))
    for (const m of media) await rt.store.del('kv', metaKey(m.key))
    setSent({ id: report.id, said, thumbs, files: [...voice.map((v, i) => ({ file: v.file, name: S.voiceNote(i + 1, lengthWords(v.ms)), bytes: 0 })), ...media.map((m) => ({ file: m.file, name: m.name, bytes: m.bytes }))] })
    void rt.drain()
  }

  useEffect(() => () => { for (const u of sent?.thumbs ?? []) URL.revokeObjectURL?.(u) }, [sent])
  // The receipt's line is read out as it changes; the sheet shows it as its title.
  const line = !receipt || receipt.state === 'unknown' ? '' : receiptWords(receipt.state, adapters.words)
  useEffect(() => { if (line) setAnnounce(line) }, [line])

  // The unmounted Send button takes focus with it: the receipt takes it instead.
  useEffect(() => { if (sent) box.current?.querySelector<HTMLElement>('[data-receipt]')?.focus() }, [sent])

  // Progress for each attachment, announced.
  void tick
  const states = sent && rt ? sent.files.map((f) => rt.part(sent.id, f.file).state) : []
  useEffect(() => {
    if (!sent || !states.length) return
    const sentCount = states.filter((s) => s === 'sent').length
    if (states.includes('failed')) setAnnounce(S.attachmentFailed)
    else setAnnounce(sentCount === states.length ? S.attachmentsAllSent : S.attachmentsSending(sentCount, states.length))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states.join(',')])

  // Under a note's name: a quiet line while it is heard, the words as plain text, or a quiet fallback.
  function heardLine(h: Heard | undefined) {
    if (!h) return null
    if (h.state === 'heard') return <span className="sac-heard" data-sac-heard="heard">{h.text}</span>
    return <span className="sac-muted sac-heard" data-sac-heard={h.state}>{h.state === 'hearing' ? S.hearingIt : S.heardLater}</span>
  }

  // ONE SHEET FROM SEND TO GOT IT (supersuit-dev#8020): the sheet that took the words shows them being sent, then changes in
  // place once they have arrived. A file that failed is named with Try again; one on its way needs no row of its own.
  const arrived = receipt?.state === 'received' || receipt?.state === 'on-mac'
  const failed = sent && rt ? sent.files.map((f) => ({ f, p: rt.part(sent.id, f.file) })).filter((x) => x.p.state === 'failed') : []

  const kinds: { id: Kind; label: string }[] = [
    { id: 'change', label: S.kindChange },
    { id: 'broken', label: S.kindBroken },
    { id: 'feedback', label: S.kindFeedback },
  ]

  return (
    <div className="sac-backdrop" data-suggest-sheet="">
      <div ref={box} className="sac-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="sac-header">
          <h2 id={titleId} className="sac-title">{!sent ? S.sheetTitle : arrived ? <><span className="sac-ok" aria-hidden="true" />{receipt?.state === 'on-mac' ? S.onMacTitle : S.gotItTitle}</> : receipt?.refused ? S.notSentTitle : S.sendingTitle}</h2>
          {onClose && !sent ? <button type="button" className="sac-button sac-close" onClick={onClose}>{S.close}</button> : null}
        </header>
        <div className="sac-sr" data-sac-live="" role="status" aria-live="polite" aria-atomic="true">{announce}</div>
        {who === undefined ? <p>{S.loading}</p> : who === null ? <p role="alert">{S.signedOut}</p> : !rt ? <p>{S.loading}</p> : sent ? (
          <div className="sac-sent" data-sac-arrived={arrived ? '' : undefined}>
            <div className="sac-receipt" data-receipt={receipt?.state ?? 'pending'} tabIndex={-1}>
              {arrived ? (receipt?.state === 'on-mac' ? null : <p className="sac-receipt-line">{S.gotItLine}</p>)
                : receipt?.refused ? <p role="alert" className="sac-error">{receipt.refused}</p>
                  : <><p className="sac-receipt-line">{S.sendingLine}</p><div className="sac-track" role="progressbar" aria-label={S.sendingTitle}><i /></div></>}
            </div>
            <div className="sac-said">
              {sent.thumbs.map((u) => <img key={u} className="sac-thumb" src={u} alt="" />)}
              <p>{sent.said || sent.files.map((f) => f.name).join(', ')}</p>
            </div>
            {failed.length ? (
              <ul className="sac-list" aria-label={S.attachmentsLabel}>
                {failed.map(({ f, p }) => (
                  <li key={f.file} className="sac-item" data-attachment-state={p.state}>
                    <span className="sac-item-name">{f.name}{f.bytes ? `, ${sizeWords(f.bytes)}` : ''}</span>
                    <span className="sac-item-state">{S.didNotSend(p.reason ?? '')}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="sac-acts">
              {!arrived && (receipt?.refused || failed.length) ? <button type="button" className="sac-button sac-primary" onClick={() => void rt.retry(sent.id)}>{S.retry}</button> : null}
              {onClose ? <button type="button" className={`sac-button${arrived ? ' sac-primary' : ''}`} onClick={onClose}>{arrived ? S.done : S.close}</button> : null}
              {arrived && onMine ? <button type="button" className="sac-button" onClick={onMine}>{S.openMine}</button> : null}
            </div>
          </div>
        ) : (
          <form className="sac-form" onSubmit={(e) => { e.preventDefault(); void send() }}>
            <div className="sac-kind">
              <label htmlFor={`${titleId}-kind`}>{S.kindLegend}</label>
              <span className="sac-select-box">
                <select id={`${titleId}-kind`} className="sac-select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </span>
            </div>

            <fieldset className="sac-group sac-sayit">
              <legend>{S.sayItLegend}</legend>
              {fieldFor('words', S.sayItLabel, words, setWords, { placeholder: kind === 'broken' ? S.sayItPlaceholderBroken : kind === 'feedback' ? S.sayItPlaceholderFeedback : S.sayItPlaceholder })}
              {voice.length ? (
                <ul className="sac-list" aria-label={S.voiceNotesLabel}>
                  {voice.map((v, i) => (
                    <li key={v.key} className="sac-item">
                      <div className="sac-item-text">
                        <span className="sac-item-name">{S.voiceNote(i + 1, lengthWords(v.ms))}</span>
                        {heardLine(heard[v.key])}
                      </div>
                      <button type="button" className="sac-button" aria-label={`${S.remove} ${S.voiceNote(i + 1, lengthWords(v.ms))}`} onClick={() => void removeVoice(v)}>{S.remove}</button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </fieldset>

            <fieldset className="sac-group">
              <legend>{S.showItLegend}</legend>
              <div className="sac-actions sac-show">
                <button type="button" className="sac-button" onClick={() => fileInput.current?.click()}>{PHOTO}{S.addImages}</button>
                <button type="button" className="sac-button" onClick={() => videoInput.current?.click()}>{VIDEO}{S.addVideo}</button>
                {adapters.snapshot ? <button type="button" className="sac-button" onClick={() => void takeScreenshot()}>{SCREEN}{S.takeScreenshot}</button> : null}
              </div>
              <input ref={fileInput} type="file" accept="image/*" multiple hidden aria-label={S.addImages} data-sac-images="" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void addMedia(f, 'image') }} />
              <input ref={videoInput} type="file" accept="video/*" hidden aria-label={S.addVideo} data-sac-video="" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void addMedia(f, 'video') }} />
              {media.length ? (
                <ul className="sac-list" aria-label={S.attachmentsLabel}>
                  {media.map((m) => (
                    <li key={m.key} className="sac-item">
                      <span className="sac-item-name">{m.name}, {sizeWords(m.bytes)}</span>
                      <button type="button" className="sac-button" aria-label={`${S.remove} ${m.name}`} onClick={() => void removeMedia(m)}>{S.remove}</button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </fieldset>

            {goes && destWords ? (
              <div className="sac-goes sac-fyi" data-sac-goes="">
                <p className="sac-goes-head" data-sac-where="">{S.filesOn(dest!.repo)}{' ('}<span className={destWords.danger ? 'sac-danger' : 'sac-muted'}>{destWords.danger ? S.publicShort : S.privateShort}</span>)</p>
                {foldToggle(S.carriesToggle(goingCount(goes)))}
                {open ? (
                  <div id={foldId} className="sac-fold-body">
                    <p className="sac-muted">{S.carriesLead}</p>
                    <ul className="sac-goes-list">{goes.filter((g) => !g.optional).map((g) => <li key={g.key} data-goes={g.key}>{g.text}</li>)}</ul>
                    {goes.some((g) => g.optional) ? <ul className="sac-goes-opts" aria-label={S.contextLegend}>{goes.filter((g) => g.optional).map(optionalRow)}</ul> : null}
                    <p className="sac-muted">{destWords.account}</p>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="sac-fyi">
                <p className="sac-muted sac-fyi" data-sac-summary="">{summary}</p>
                {rows.some((g) => g.optional) ? foldToggle(S.alsoSharedToggle(rows.filter((g) => g.optional && isOn(g.key)).length)) : null}
                {open && rows.some((g) => g.optional) ? (
                  <div id={foldId} className="sac-fold-body">
                    <ul className="sac-goes-opts" aria-label={S.contextLegend}>{rows.filter((g) => g.optional).map(optionalRow)}</ul>
                  </div>
                ) : null}
              </div>
            )}

            {/* The app's own note: under the list, before Send, never instead of it. */}
            {S.destinationNote ? <p className="sac-note" data-sac-note="">{S.destinationNote}</p> : null}

            {error ? <p role="alert" className="sac-error">{error}</p> : null}
            <div className="sac-actions sac-send">
              <button type="submit" className="sac-button sac-primary" disabled={!hasAnything} aria-describedby={hasAnything ? undefined : `${titleId}-hint`}>{S.send}</button>
              {hasAnything ? null : <span id={`${titleId}-hint`} className="sac-muted">{S.sendHint}</span>}
            </div>
          </form>
        )}
        <Toasts />
      </div>
    </div>
  )
}
