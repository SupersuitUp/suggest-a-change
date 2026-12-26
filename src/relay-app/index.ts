// "@supersuit/suggest-a-change/relay-app": an app's own server files Suggest-a-change reports through the Supersuit
// Suggestions relay, with no maintainer Mac and no GitHub token (generalized so every
// living-template app shares one copy).
//
// Until 2026-11-01 a maintainer's Mac collected each suggestion from the app and filed the issue. Supersuit retired that
// inbox, so an app's suggestions waited for a machine that never came. Now the app files them itself: the relay (the
// Supersuit Suggestions GitHub App, RELAY_URL) opens the issue on the app's repo.
//
// HOW IT JOINS THE QUEUE. The app's server is one more maintainer, RELAY_MAINTAINER, in the store's maintainers. The store
// keeps a settled mark per maintainer exactly as it does for a Mac, and `reopen` clears it when a follow-up or a late
// file arrives. So `listOpenFor(maintainer)` is this server's queue, and a report leaves it only once it is filed (or
// held) and settled at the revision it was read at.
//
// WHO SAYS WHAT. There is no secret. Each request carries `authorization: <scheme> <this app's host>` and
// `x-suggestion-report: <report id>`. Before it sends, the server records the sha256 of the exact body under that report
// and action (RelayLedger.recordSend). The relay then calls this host back at its attest route, and files only when
// `attest` says yes. The relay takes only hosts on its own list, and runs its own privacy catch: a hit answers 409 and
// the report is HELD here, with the kinds of thing it found and never the words.
//
// WHO ASKED. Every report names the person who sent it (ContinentalWorks/family-template#22, 2026-12-07): the server
// half refuses a submit from a member with no name, so the stored report carries `who.name`, and reportOf sends
// `who: { role, name }` with the same name as the filing's `filerName`. The relay's Filed by line reads
// "<name> (<role>), through Suggest a change in <app>". Until 2026-12-07 no name was sent and the line said
// "A family member"; a report stored before then still files that way, with no name.
//
// Every step is idempotent: the relay answers the same issue for the same report id, a status moves only from the status
// it was read at, and a follow-up is sent once (RelayRecord.sent). Web-standard only (fetch, crypto.subtle).
import { END, FLOW, ROLES, currentStatus, meaningFor, wordsFor } from '../contract.mjs'
import { INCOMPLETE_GRACE_MS, READ_TTL_MS, reportRevision, type HostedStore, type StoredReport, type SubmitterNews } from '../server/handlers.ts'
import { GitHubError, type Fetch } from '../github/api.ts'
import { relayFiler, type RelayFile, type RelayFiler } from '../github/filer.ts'

export const RELAY_URL = 'https://freedom.continentalworks.ai/api/suit/suggestions'
/** The maintainer id an app's server queues under in its store. */
export const RELAY_MAINTAINER = 'supersuit-relay'
/** How long a sent body can be vouched for: the relay calls back inside its own request, within seconds. */
export const ATTEST_MS = 2 * 60_000
const LEASE_MS = 10 * 60_000
const PAGE = 10
const ACTIONS = ['file', 'follow-up', 'status', 'upload-url']
const DIGEST = /^[0-9a-f]{64}$/

export interface RelayConfig { url: string; host: string }

/** Where the relay is and which host this app is (its own `site`), or null without a valid https site.
 *  SUGGEST_RELAY_URL (or the older FY_SUGGEST_RELAY_URL) moves the relay, https only. */
export function relayConfig(site: string | undefined, env: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}): RelayConfig | null {
  let host = ''
  try { host = new URL(String(site ?? '')).host.toLowerCase() } catch { return null }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null
  const url = (env.SUGGEST_RELAY_URL ?? '').trim() || (env.FY_SUGGEST_RELAY_URL ?? '').trim() || RELAY_URL
  if (!/^https:\/\//.test(url)) return null
  return { url: url.replace(/\/+$/, ''), host }
}

/** What this server filed for one report. */
export interface RelayRecord { repo: string; number: number; url: string; open: boolean; sent: string[] }

/** Where an app keeps what it sent and what it filed. firestoreLedger for Firestore, memoryLedger for tests. */
export interface RelayLedger {
  /** Remembers that a body with this key (`<id>__<action>__<sha256>`) was sent at `at` (ms). */
  recordSend(key: string, at: number): Promise<void>
  /** When a body with this key was sent, or null. */
  sentAt(key: string): Promise<number | null>
  record(id: string): Promise<RelayRecord | null>
  /** Merges these fields into the report's record, creating it when missing. */
  setRecord(id: string, partial: Partial<RelayRecord>): Promise<void>
  /** At most `limit` records whose issue is still open. */
  openRecords(limit: number): Promise<({ id: string } & RelayRecord)[]>
  backfilled(): Promise<boolean>
  markBackfilled(marked?: number): Promise<void>
}

/** In memory, for tests and one-process demos only. */
export function memoryLedger(): RelayLedger {
  const sends = new Map<string, number>()
  const records = new Map<string, RelayRecord>()
  let done = false
  return {
    async recordSend(k, at) { sends.set(k, at) },
    async sentAt(k) { return sends.get(k) ?? null },
    async record(id) { const r = records.get(id); return r ? structuredClone(r) : null },
    async setRecord(id, p) { records.set(id, { ...(records.get(id) ?? {}), ...structuredClone(p) } as RelayRecord) },
    async openRecords(limit) { return [...records].filter(([, r]) => r.open === true).slice(0, limit).map(([id, r]) => ({ id, ...structuredClone(r) })) },
    async backfilled() { return done },
    async markBackfilled() { done = true },
  }
}

// Only the parts of the Firestore API used here, typed structurally, so the package never depends on firebase-admin.
// A firebase-admin `Firestore` satisfies it.
export interface FirestoreDocLike {
  readonly id: string
  readonly exists: boolean
  data(): unknown
  readonly ref: FirestoreRefLike
}
export interface FirestoreRefLike {
  get(): Promise<FirestoreDocLike>
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>
}
export interface FirestoreQueryLike { get(): Promise<{ readonly empty: boolean; readonly docs: FirestoreDocLike[] }> }
export interface FirestoreLike {
  collection(name: string): {
    doc(id: string): FirestoreRefLike
    get(): Promise<{ readonly empty: boolean; readonly docs: FirestoreDocLike[] }>
    where(field: string, op: '==', value: unknown): { limit(n: number): FirestoreQueryLike }
  }
}

/** The backfill marker's doc id inside `records` (the first family app's own name, so its data keeps working). */
export const BACKFILL_DOC = '_backfilled'

/** A ledger over Firestore: `records/<report id>` = RelayRecord, `sends/<key>` = { at }, `records/_backfilled` = { at, marked }. */
export function firestoreLedger(db: FirestoreLike, names: { records: string; sends: string }): RelayLedger {
  const recs = () => db.collection(names.records)
  return {
    async recordSend(k, at) { await db.collection(names.sends).doc(k).set({ at }) },
    async sentAt(k) {
      const at = ((await db.collection(names.sends).doc(k).get()).data() as { at?: unknown } | undefined)?.at
      return typeof at === 'number' ? at : null
    },
    async record(id) { const s = await recs().doc(id).get(); return s.exists ? (s.data() as RelayRecord) : null },
    async setRecord(id, p) { await recs().doc(id).set({ ...p }, { merge: true }) },
    async openRecords(limit) {
      const snap = await recs().where('open', '==', true).limit(limit).get()
      return snap.docs.map((s) => ({ id: s.id, ...(s.data() as RelayRecord) }))
    },
    async backfilled() { return (await recs().doc(BACKFILL_DOC).get()).exists },
    async markBackfilled(marked = 0) { await recs().doc(BACKFILL_DOC).set({ at: new Date().toISOString(), marked }) },
  }
}

/** For relayBackfill over Firestore: marks every report in `reportsCollection` that is still waiting (received) and has
 *  no `settled_<maintainer>` field as unsettled for that maintainer, so its queue sees it. Answers how many it marked. */
export async function backfillReports(db: FirestoreLike, reportsCollection: string, maintainer: string = RELAY_MAINTAINER): Promise<number> {
  const field = `settled_${maintainer}`
  let marked = 0
  for (const s of (await db.collection(reportsCollection).get()).docs) {
    const d = (s.data() ?? {}) as { timeline?: { status?: string }[]; [k: string]: unknown }
    if (field in d) continue
    if (currentStatus(d.timeline?.[d.timeline.length - 1]?.status ?? 'received') !== 'received') continue
    await s.ref.set({ [field]: false }, { merge: true })
    marked++
  }
  return marked
}

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((x) => x.toString(16).padStart(2, '0')).join('')
const sendKey = (id: string, action: string, digest: string) => `${id}__${action}__${digest}`

/** A filer for one report: every call to the relay first records its body's digest, so `attest` can vouch for it.
 *  `scheme` is the authorization scheme, 'App' by default; an app the relay already knows under another one (family
 *  apps: 'Family') passes it. */
export function filerFor(c: RelayConfig, ledger: RelayLedger, reportId: string, opts: { fetch?: Fetch; now?: () => number; scheme?: string } = {}): RelayFiler {
  const real = opts.fetch ?? globalThis.fetch
  const now = opts.now ?? Date.now
  const recording: Fetch = async (input, init) => {
    const url = String(input)
    if (url.startsWith(`${c.url}/`) && typeof init?.body === 'string') {
      const action = url.slice(c.url.length + 1).split(/[/?#]/)[0]
      await ledger.recordSend(sendKey(reportId, action, await sha256(init.body)), now())
    }
    return real(input, init)
  }
  return relayFiler({ url: c.url, headers: { authorization: `${opts.scheme ?? 'App'} ${c.host}`, 'x-suggestion-report': reportId }, fetch: recording })
}

/** The relay's callback: did this server just send a body with this digest, for this report and action? The attest
 *  route answers `{ ok: true }` only when this is true. */
export async function attest(ledger: RelayLedger, id: string, body: unknown, now: () => number = Date.now): Promise<boolean> {
  const b = (body ?? {}) as { action?: unknown; digest?: unknown }
  if (typeof b.action !== 'string' || !ACTIONS.includes(b.action) || typeof b.digest !== 'string' || !DIGEST.test(b.digest)) return false
  const at = await ledger.sentAt(sendKey(id, b.action, b.digest))
  return typeof at === 'number' && now() - at <= ATTEST_MS
}

export interface RelayAppDeps {
  store: HostedStore
  ledger: RelayLedger
  /** The relay, speaking for one report (filerFor). */
  filerFor: (reportId: string) => RelayFiler
  /** owner/name the issues go to. */
  repo: string
  /** The relay's id for this app (its own app table). */
  app: string
  /** The app's name, as the issue says it. */
  appName?: string
  /** The words a status line uses for whoever looks after the app. */
  owner: string
  tell: (news: SubmitterNews) => void | Promise<void>
  /** The maintainer id this server queues under. Default RELAY_MAINTAINER. */
  maintainer?: string
  /** Reads a stored file through its short-lived link. */
  fetch?: Fetch
  now?: () => number
}

const cur = (r: StoredReport) => currentStatus(r.timeline[r.timeline.length - 1]?.status ?? 'received')
const lastStatus = (r: StoredReport) => r.timeline[r.timeline.length - 1]?.status
const iso = (ms: number) => new Date(ms).toISOString()
type Media = { file: string; type?: string }
type Voice = { file: string }
type Up = { followId: string; words?: string; voice?: Voice[] }
const media = (r: StoredReport) => (r.media as Media[] | undefined) ?? []
const voice = (r: StoredReport) => (r.voice as Voice[] | undefined) ?? []
const ups = (r: StoredReport) => (r.followUps as Up[] | undefined) ?? []
const fileNames = (r: StoredReport) => [...media(r).map((m) => m.file), ...voice(r).map((v) => v.file), ...ups(r).flatMap((f) => (f.voice ?? []).map((v) => v.file))]
const complete = (r: StoredReport) => fileNames(r).every((f) => r.files?.[f]?.sha256)

/** The sender's name as the report keeps it, or undefined for a report stored before names were required. */
const nameOf = (r: StoredReport) => (typeof r.who?.name === 'string' && r.who.name.trim() ? r.who.name.trim() : undefined)

/** The report as the contract shapes it, which is all the relay is sent: never the store's bookkeeping, never the
 *  member's key. `who` is the sender's role and name, so the issue says who asked. */
export function reportOf(r: StoredReport): Record<string, unknown> {
  const name = nameOf(r)
  return {
    id: r.id, kind: r.kind, words: (r.words as string | undefined) ?? '',
    who: { role: ROLES.includes(r.who?.role) ? r.who.role : 'member', ...(name ? { name } : {}) },
    voice: r.voice ?? [], media: r.media ?? [], where: r.where, diagnostics: r.diagnostics, followUps: [],
    ...(r.context ? { context: r.context } : {}),
  }
}

async function readFiles(d: RelayAppDeps, r: StoredReport, names: string[]): Promise<RelayFile[]> {
  const f = d.fetch ?? globalThis.fetch
  const out: RelayFile[] = []
  for (const name of names) {
    const v = r.files?.[name]
    if (!v?.sha256) continue
    const link = await d.store.readUrl({ reportId: r.id, file: name, ttlMs: READ_TTL_MS })
    const res = await f(link.url)
    // A file that cannot be read now fails THIS try; the whole report is tried again (nothing is settled).
    if (!res.ok) throw new Error(`reading ${name} of ${r.id} answered ${res.status}`)
    out.push({ name, type: String(v.type ?? 'application/octet-stream'), bytes: new Uint8Array(await res.arrayBuffer()) })
  }
  return out
}

async function moved(d: RelayAppDeps, r: StoredReport, status: string, extra: { note?: string; issue?: { repo: string; number: number; url: string } }) {
  await d.tell({
    member: r.who.member, reportId: r.id, status, words: wordsFor(status, { owner: d.owner }),
    meaning: meaningFor(status, { owner: d.owner, issue: extra.issue }), ended: END.includes(status),
    ...(status === 'not-planned' && extra.note ? { note: extra.note } : {}), ...(extra.issue ? { issue: extra.issue } : {}),
  } as SubmitterNews)
}

/** Why the relay stopped a report for good, in kinds and never in words, or null for an error a later pass may get past.
 *  A 422 is about the content (a credential, a file it does not take), so the same report gets the same answer each time. */
function stopped(err: unknown): string[] | null {
  if (!(err instanceof GitHubError)) return null
  const body = err.body as { held?: unknown; hits?: { kind?: string }[]; kinds?: unknown } | null
  if (err.status === 409 && body?.held) return [...new Set((body.hits ?? []).map((h) => String(h.kind ?? 'private')))]
  if (err.status !== 422) return null
  const kinds = Array.isArray(body?.kinds) ? body.kinds.filter((k): k is string => typeof k === 'string') : []
  return kinds.length ? [...new Set(kinds)] : ['refused']
}

async function sendUps(d: RelayAppDeps, r: StoredReport, issue: { repo: string; number: number }, list: Up[], sent: string[]) {
  for (const u of list) {
    const files = await readFiles(d, r, (u.voice ?? []).map((v) => v.file))
    try { await d.filerFor(r.id).followUp({ repo: issue.repo, number: issue.number, reportId: r.id, words: u.words ?? '', files }) } catch (err) {
      const flags = stopped(err)
      if (!flags) throw err
      // It stays in the app with its report. Counted as dealt with, or it would stop every later follow-up behind it.
      console.error(`a follow-up of suggestion ${r.id} stays in the app: the relay will never take it as it is (${flags.join(', ')})`)
    }
    sent = [...sent, u.followId]
    await d.ledger.setRecord(r.id, { sent })
  }
}

/** One report: filed (or held), or its new follow-ups sent, then settled. Answers what happened, for a log. */
async function one(d: RelayAppDeps, r: StoredReport): Promise<string> {
  const now = d.now ?? Date.now
  const by = d.maintainer ?? RELAY_MAINTAINER
  const mine = await d.ledger.record(r.id)
  const status = cur(r)
  await d.store.claim(r.id, by, LEASE_MS)
  const settle = async (what: string) => { await d.store.settle(r.id, by, reportRevision(r)); return what }

  if (status === 'received' && !mine) {
    let issue: { number: number; url: string }
    try {
      const version = (r.diagnostics as { appVersion?: unknown } | undefined)?.appVersion
      issue = await d.filerFor(r.id).file({
        repo: d.repo, app: d.app, report: reportOf(r), ...(d.appName ? { appName: d.appName } : {}),
        ...(nameOf(r) ? { filerName: nameOf(r) } : {}),
        ...(typeof version === 'string' ? { appVersion: version } : {}),
        files: await readFiles(d, r, [...media(r).map((m) => m.file), ...voice(r).map((v) => v.file)]),
      })
    } catch (err) {
      // The relay's privacy catch found a name, an address or a secret (409), or the relay refuses what the report holds
      // (422): it is held for the owner, and nothing went to GitHub.
      const flags = stopped(err)
      if (flags) {
        if ((err as GitHubError).status === 422) console.error(`suggestion ${r.id} is held: the relay will never take it as it is (${flags.join(', ')})`)
        if (await d.store.setStatus(r.id, { status: 'held', by: FLOW.held.actor, at: iso(now()), flags }, lastStatus(r)))
          return settle('held')
        return 'moved elsewhere'
      }
      throw err
    }
    const full = { repo: d.repo, number: issue.number, url: issue.url }
    // The record first: a pass that dies after it never files the report twice, and a later pass sends its follow-ups.
    await d.ledger.setRecord(r.id, { ...full, open: true, sent: ups(r).map((u) => u.followId) })
    // Follow-ups that arrived before the filing go onto the new issue now.
    if (ups(r).length) await sendUps(d, r, full, ups(r), [])
    if (await d.store.setStatus(r.id, { status: 'open', by: FLOW.open.actor, at: iso(now()), issue: full }, lastStatus(r)))
      await moved(d, r, 'open', { issue: full })
    return settle('filed')
  }

  if (mine && status === 'open') {
    const fresh = ups(r).filter((u) => !mine.sent.includes(u.followId))
    if (fresh.length) await sendUps(d, r, mine, fresh, mine.sent)
    return settle(fresh.length ? 'followed up' : 'nothing new')
  }

  // Held for the owner, closed, or filed by someone else: nothing for the relay to do.
  return settle('left')
}

/** Files what is waiting: one page of this server's queue. A report still waiting on its files is left for its grace. */
export async function relayPass(d: RelayAppDeps): Promise<Record<string, string>> {
  const now = d.now ?? Date.now
  const out: Record<string, string> = {}
  for (const r of await d.store.listOpenFor(d.maintainer ?? RELAY_MAINTAINER, { limit: PAGE })) {
    if (!complete(r) && now() - Date.parse(r.receivedAt) < INCOMPLETE_GRACE_MS) { out[r.id] = 'waiting for files'; continue }
    try { out[r.id] = await one(d, r) } catch (err) {
      // Left claimed: the lease runs out and the next pass tries again. The error is the relay's or the bucket's, never the report's words.
      console.error(`filing suggestion ${r.id} through the relay failed`, err instanceof Error ? err.message : err)
      out[r.id] = 'failed, tried again later'
    }
  }
  return out
}

/** Asks the relay where each issue this server filed stands, and carries a close back to the sender. */
export async function relayStatusPass(d: RelayAppDeps): Promise<Record<string, string>> {
  const now = d.now ?? Date.now
  const records = await d.ledger.openRecords(100)
  if (!records.length) return {}
  const states = await d.filerFor(records[0].id).status(records.map((x) => ({ repo: x.repo, number: x.number })))
  const out: Record<string, string> = {}
  for (const x of records) {
    const s = states.find((y) => y.number === x.number && y.repo.toLowerCase() === x.repo.toLowerCase())
    if (!s || !END.includes(s.status)) continue
    const r = await d.store.get(x.id)
    if (!r) { await d.ledger.setRecord(x.id, { open: false }); continue }
    const issue = { repo: x.repo, number: x.number, url: x.url }
    if (cur(r) === 'open' && await d.store.setStatus(x.id, { status: s.status, by: FLOW[s.status as 'done'].actor, at: iso(now()), issue, ...(s.reason ? { note: s.reason } : {}) }, lastStatus(r)))
      await moved(d, r, s.status, { issue, ...(s.reason ? { note: s.reason } : {}) })
    await d.ledger.setRecord(x.id, { open: false })
    out[x.id] = s.status
  }
  return out
}

/** Reports stored before an app filed through the relay carry no mark for it, so its queue never sees them. Once, this
 *  runs `markUnsettled` (backfillReports over Firestore) and records that it ran. Answers how many were marked, 0 after. */
export async function relayBackfill(ledger: RelayLedger, markUnsettled: () => Promise<number>): Promise<number> {
  if (await ledger.backfilled()) return 0
  const marked = await markUnsettled()
  await ledger.markBackfilled(marked)
  return marked
}
