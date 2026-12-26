// An app's own server files suggestions through the Supersuit Suggestions relay, with no maintainer Mac
// (generalized here so every living-template app shares one copy). The relay is
// a fake: what matters is what the app sends it, and what the app's store and the sender see after.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attest, ATTEST_MS, backfillReports, filerFor, firestoreLedger, memoryLedger, relayBackfill, relayConfig, relayPass,
  relayStatusPass, RELAY_MAINTAINER, RELAY_URL, type RelayAppDeps, type RelayLedger,
} from '../../src/relay-app/index.ts'
import { GitHubError, type RelayFiler } from '../../src/github/index.ts'
import type { StoredReport, SubmitterNews } from '../../src/server/index.ts'
import { makeMemoryStore } from '../server/memory-store.ts'

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((x) => x.toString(16).padStart(2, '0')).join('')
const REPO = 'acme/family-app'
const ID1 = 'r-20261205120000-aaaaaa'
const ID2 = 'r-20261205120001-bbbbbb'
const ISSUE = { number: 31, url: `https://github.com/${REPO}/issues/31` }

let mem = makeMemoryStore()
let ledger: RelayLedger = memoryLedger()
const told: SubmitterNews[] = []
let filer: { file: ReturnType<typeof vi.fn>; followUp: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn>; comment: ReturnType<typeof vi.fn>; capabilities: ReturnType<typeof vi.fn> }
const deps = (extra: Partial<RelayAppDeps> = {}): RelayAppDeps => ({
  store: mem.store, ledger, filerFor: () => filer as unknown as RelayFiler, repo: REPO, app: 'family', appName: 'Fixture',
  owner: 'Mo or Lee', tell: (n) => { told.push(n) }, now: () => mem.now(), ...extra,
})
const report = (id: string, words = 'the button is small', extra: Partial<StoredReport> = {}): StoredReport => ({
  id, kind: 'change', words, who: { member: 'member-1', name: 'Amy', role: 'member' }, media: [], voice: [], where: { screen: 'growth', route: '/growth' },
  diagnostics: {}, timeline: [{ status: 'received', by: 'app', at: new Date(mem.now()).toISOString() }], receivedAt: new Date(mem.now()).toISOString(), ...extra,
})
const send = async (id: string, words?: string, extra?: Partial<StoredReport>) => { expect(await mem.store.put(report(id, words, extra))).toBe('created') }
const followUp = async (id: string, followId: string, words: string) => {
  expect(await mem.store.addFollowUp(id, { followId, words, at: new Date(mem.now()).toISOString(), by: 'member', voice: [] }, { max: 10, maxVoice: 10, voiceTotalMs: 600_000, closed: ['done', 'not-planned'] })).toBe('added')
  await mem.store.reopen(id) // what the module's follow-up route does
}
const statuses = async (id: string) => (await mem.store.get(id))!.timeline.map((t) => t.status)

beforeEach(() => {
  mem = makeMemoryStore(Date.parse('2026-12-05T12:00:00.000Z'))
  ledger = memoryLedger()
  told.length = 0
  filer = { file: vi.fn(async () => ISSUE), followUp: vi.fn(async () => ({ id: 1, url: `${ISSUE.url}#c1` })), status: vi.fn(async () => []), comment: vi.fn(), capabilities: vi.fn() }
})

describe('the app speaks for itself, with no secret', () => {
  it('is its own site\'s host, sent to the relay\'s own address unless another https one is set', () => {
    expect(RELAY_URL).toBe('https://freedom.continentalworks.ai/api/suit/suggestions')
    expect(RELAY_MAINTAINER).toBe('supersuit-relay')
    expect(relayConfig('https://family.example', {})).toEqual({ url: RELAY_URL, host: 'family.example' })
    expect(relayConfig('https://family.example/', { SUGGEST_RELAY_URL: 'https://relay.example/s/' })).toEqual({ url: 'https://relay.example/s', host: 'family.example' })
    // The name the first family app used first still moves it, and the new name wins when both are set.
    expect(relayConfig('https://family.example', { FY_SUGGEST_RELAY_URL: 'https://old.example/s' })).toEqual({ url: 'https://old.example/s', host: 'family.example' })
    expect(relayConfig('https://family.example', { SUGGEST_RELAY_URL: 'https://new.example', FY_SUGGEST_RELAY_URL: 'https://old.example' })!.url).toBe('https://new.example')
    for (const site of [undefined, '', 'not a url', 'http://localhost:3000']) expect(relayConfig(site, {}), String(site)).toBeNull()
    expect(relayConfig('https://family.example', { SUGGEST_RELAY_URL: 'http://relay.example' })).toBeNull()
    expect(relayConfig('https://family.example', { FY_SUGGEST_RELAY_URL: 'http://relay.example' })).toBeNull()
  })

  it('names its host and the report on every call, and vouches for exactly the body it sent, for two minutes', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) })
      // The relay asks back inside its own request: the app must already say yes.
      expect(await attest(ledger, ID1, { action: 'file', digest: await sha(String(init.body)) }, () => mem.now())).toBe(true)
      return new Response(JSON.stringify(ISSUE), { status: 200 })
    }) as unknown as typeof fetch
    const c = relayConfig('https://family.example', {})!
    await filerFor(c, ledger, ID1, { fetch: fake, now: () => mem.now() }).file({ repo: REPO, app: 'family', report: { id: ID1 }, files: [] })
    expect(calls[0].url).toBe(`${RELAY_URL}/file`)
    expect(calls[0].headers).toMatchObject({ authorization: 'App family.example', 'x-suggestion-report': ID1 })
    const digest = await sha(calls[0].body)
    // Another body, another action, another report, a malformed ask, or too late: no.
    expect(await attest(ledger, ID1, { action: 'file', digest: 'f'.repeat(64) }, () => mem.now())).toBe(false)
    expect(await attest(ledger, ID1, { action: 'follow-up', digest }, () => mem.now())).toBe(false)
    expect(await attest(ledger, ID2, { action: 'file', digest }, () => mem.now())).toBe(false)
    for (const bad of [null, {}, { action: 'code', digest }, { action: 'file', digest: 'XYZ' }]) expect(await attest(ledger, ID1, bad, () => mem.now())).toBe(false)
    expect(await attest(ledger, ID1, { action: 'file', digest }, () => mem.now() + ATTEST_MS + 1)).toBe(false)
    expect(await attest(ledger, ID1, { action: 'file', digest }, () => mem.now() + ATTEST_MS)).toBe(true)
  })

  it('speaks as "App <host>" by default, and keeps a scheme an app already registered with the relay', async () => {
    const seen: string[] = []
    const fake = (async (_url: string, init: RequestInit) => { seen.push((init.headers as Record<string, string>).authorization); return new Response(JSON.stringify(ISSUE)) }) as unknown as typeof fetch
    const c = relayConfig('https://family.example', {})!
    await filerFor(c, ledger, ID1, { fetch: fake }).file({ repo: REPO, report: { id: ID1 } })
    await filerFor(c, ledger, ID1, { fetch: fake, scheme: 'Family' }).file({ repo: REPO, report: { id: ID1 } })
    expect(seen).toEqual(['App family.example', 'Family family.example'])
  })

  it('records nothing for a call that is not to the relay', async () => {
    const recordSend = vi.fn(async () => {})
    const spy: RelayLedger = { ...memoryLedger(), recordSend }
    const fake = (async () => new Response(JSON.stringify(ISSUE))) as unknown as typeof fetch
    const c = relayConfig('https://family.example', { SUGGEST_RELAY_URL: 'https://relay.example/s' })!
    await filerFor(c, spy, ID1, { fetch: fake }).file({ repo: REPO, report: { id: ID1 } })
    expect(recordSend).toHaveBeenCalledTimes(1)
    expect(recordSend.mock.calls[0]).toEqual([expect.stringMatching(new RegExp(`^${ID1}__file__[0-9a-f]{64}$`)), expect.any(Number)])
  })
})

describe('a suggestion becomes an issue with no Mac', () => {
  it('files it once, says it is open with its issue, and tells the person who sent it', async () => {
    await send(ID1)
    expect(await relayPass(deps())).toEqual({ [ID1]: 'filed' })
    expect(filer.file).toHaveBeenCalledTimes(1)
    const sent = filer.file.mock.calls[0][0]
    expect(sent).toMatchObject({ repo: REPO, app: 'family', appName: 'Fixture', files: [] })
    expect(sent.report).toMatchObject({ id: ID1, words: 'the button is small' })
    // Only the contract's fields: never the member's id, never the store's bookkeeping.
    expect(JSON.stringify(sent)).not.toContain('member-1')
    // Who asked, by the name the app gave them (family-template#22): in the report and as the issue's filer.
    expect(sent.report.who).toEqual({ role: 'member', name: 'Amy' })
    expect(sent.filerName).toBe('Amy')
    for (const k of ['timeline', 'files', 'claims', 'receivedAt']) expect(sent.report).not.toHaveProperty(k)
    expect(await statuses(ID1)).toEqual(['received', 'open'])
    expect((await mem.store.get(ID1))!.timeline.at(-1)).toMatchObject({ issue: { repo: REPO, ...ISSUE } })
    expect(told.map((n) => [n.member, n.status])).toEqual([['member-1', 'open']])
    expect(await ledger.record(ID1)).toEqual({ repo: REPO, ...ISSUE, open: true, sent: [] })
    // Settled for the relay: the next pass finds nothing, and a Mac's own queue is untouched.
    expect(await relayPass(deps())).toEqual({})
    expect(filer.file).toHaveBeenCalledTimes(1)
    expect((await mem.store.listOpenFor('mo', { limit: 10 })).map((r) => r.id)).toEqual([ID1])
  })

  it('a report stored before names were required still files, with no name, and a role is the stored one', async () => {
    await send(ID1, 'old one', { who: { member: 'member-1', role: 'member' } })
    await send(ID2, 'from the owner', { who: { member: 'mo', name: '  Mo  ', role: 'maintainer' } })
    await relayPass(deps())
    const [old, owner] = filer.file.mock.calls.map((c) => c[0])
    expect(old.report.who).toEqual({ role: 'member' })
    expect(old).not.toHaveProperty('filerName')
    expect(owner.report.who).toEqual({ role: 'maintainer', name: 'Mo' })
    expect(owner.filerName).toBe('Mo')
  })

  it('sends a later follow-up onto the same issue, once, and never files the report again', async () => {
    await send(ID1)
    await relayPass(deps())
    await followUp(ID1, 'f1', 'and the colour')
    expect(await relayPass(deps())).toEqual({ [ID1]: 'followed up' })
    expect(filer.followUp).toHaveBeenCalledWith({ repo: REPO, number: 31, reportId: ID1, words: 'and the colour', files: [] })
    expect((await ledger.record(ID1))!.sent).toEqual(['f1'])
    expect(await relayPass(deps())).toEqual({})
    expect(filer.file).toHaveBeenCalledTimes(1)
    expect(filer.followUp).toHaveBeenCalledTimes(1)
  })

  it('holds a report the relay\'s privacy catch stopped, says only what kind of thing it found, and tells nobody', async () => {
    await send(ID1, 'Dr. Example said so')
    filer.file.mockRejectedValueOnce(new GitHubError('the suggestion relay answered 409 to file', 409, { held: true, hits: [{ kind: 'name', text: 'Example' }, { kind: 'name', text: 'Other' }] }))
    expect(await relayPass(deps())).toEqual({ [ID1]: 'held' })
    expect(await statuses(ID1)).toEqual(['received', 'held'])
    const last = (await mem.store.get(ID1))!.timeline.at(-1)!
    expect(last.flags).toEqual(['name'])
    expect(JSON.stringify(last)).not.toContain('Example')
    expect(told).toEqual([])
    expect(await relayPass(deps())).toEqual({})
  })

  it('holds a report the relay will never take (422), with the kind of thing it found, and never sends it again', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await send(ID1, 'the key is EXAMPLE')
    filer.file.mockRejectedValue(new GitHubError('the suggestion relay answered 422 to file', 422, { error: 'a credential was found', kinds: ['credential'] }))
    expect(await relayPass(deps())).toEqual({ [ID1]: 'held' })
    expect((await mem.store.get(ID1))!.timeline.at(-1)).toMatchObject({ status: 'held', flags: ['credential'] })
    expect(String(said.mock.calls[0])).toMatch(/credential/)
    expect(String(said.mock.calls[0])).not.toContain('EXAMPLE')
    mem.advance(11 * 60_000)
    expect(await relayPass(deps())).toEqual({})
    expect(filer.file).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })

  it('holds a 422 that names no kind as refused', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    await send(ID1)
    filer.file.mockRejectedValueOnce(new GitHubError('the suggestion relay answered 422 to file', 422, { error: 'the file is not a picture' }))
    expect(await relayPass(deps())).toEqual({ [ID1]: 'held' })
    expect((await mem.store.get(ID1))!.timeline.at(-1)!.flags).toEqual(['refused'])
    said.mockRestore()
  })

  it('leaves a report waiting when the relay fails, and tries it again once the lease runs out', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await send(ID1)
    filer.file.mockRejectedValueOnce(new GitHubError('the suggestion relay answered 503 to file', 503, null))
    expect(await relayPass(deps())).toEqual({ [ID1]: 'failed, tried again later' })
    expect(await statuses(ID1)).toEqual(['received'])
    expect(await relayPass(deps())).toEqual({}) // still claimed
    mem.advance(11 * 60_000)
    expect(await relayPass(deps())).toEqual({ [ID1]: 'filed' })
    expect(await statuses(ID1)).toEqual(['received', 'open'])
    quiet.mockRestore()
  })

  it('reads each stored file through its short read link and sends the bytes; waits for files still arriving', async () => {
    await send(ID1, 'see the picture', { media: [{ file: 'shot.png', type: 'image/png' }] })
    // Not verified yet, and well inside the grace: left waiting, and nothing is claimed.
    expect(await relayPass(deps())).toEqual({ [ID1]: 'waiting for files' })
    expect(filer.file).not.toHaveBeenCalled()
    const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    await mem.upload(ID1, 'shot.png', bytes)
    expect(await mem.store.setFile(ID1, 'shot.png', { type: 'image/png', bytes: bytes.length, sha256: 'a'.repeat(64) })).toBe(true)
    const read = (async (url: string) => { const b = await mem.getViaLink(url); return b ? new Response(b as BodyInit) : new Response(null, { status: 404 }) }) as unknown as typeof fetch
    expect(await relayPass(deps({ fetch: read }))).toEqual({ [ID1]: 'filed' })
    const files = filer.file.mock.calls[0][0].files
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ name: 'shot.png', type: 'image/png' })
    expect([...files[0].bytes]).toEqual([...bytes])
  })

  it('queues under the maintainer it is given, so an app can keep its own id', async () => {
    await send(ID1)
    expect(await relayPass(deps({ maintainer: 'family-relay' }))).toEqual({ [ID1]: 'filed' })
    expect(await relayPass(deps({ maintainer: 'family-relay' }))).toEqual({})
    // The default id never settled it, so its queue still offers it, and the record stops a second filing.
    expect(await relayPass(deps())).toEqual({ [ID1]: 'nothing new' })
    expect(filer.file).toHaveBeenCalledTimes(1)
  })
})

describe('the issue\'s state comes back to the sender', () => {
  it('a closed issue moves the suggestion to done or not planned, tells the sender once, and is asked about no more', async () => {
    await send(ID1)
    await send(ID2, 'another one')
    filer.file.mockResolvedValueOnce(ISSUE).mockResolvedValueOnce({ number: 32, url: `https://github.com/${REPO}/issues/32` })
    await relayPass(deps())
    told.length = 0
    filer.status.mockResolvedValueOnce([{ repo: REPO, number: 31, status: 'done' }, { repo: REPO.toUpperCase(), number: 32, status: 'not-planned', reason: 'too big for now' }])
    expect(await relayStatusPass(deps())).toEqual({ [ID1]: 'done', [ID2]: 'not-planned' })
    expect(await statuses(ID1)).toEqual(['received', 'open', 'done'])
    expect(await statuses(ID2)).toEqual(['received', 'open', 'not-planned'])
    expect(told.map((n) => [n.reportId, n.status, n.note])).toEqual([[ID1, 'done', undefined], [ID2, 'not-planned', 'too big for now']])
    expect(await relayStatusPass(deps())).toEqual({})
    expect(filer.status).toHaveBeenCalledTimes(1)
  })

  it('an issue still open changes nothing', async () => {
    await send(ID1)
    await relayPass(deps())
    filer.status.mockResolvedValueOnce([{ repo: REPO, number: 31, status: 'open' }])
    expect(await relayStatusPass(deps())).toEqual({})
    expect(await statuses(ID1)).toEqual(['received', 'open'])
    expect((await ledger.record(ID1))!.open).toBe(true)
  })
})

describe('suggestions sent before the app filed through the relay', () => {
  it('are marked once for the relay when still waiting, and the marker stops a second run', async () => {
    const mark = vi.fn(async () => 3)
    expect(await relayBackfill(ledger, mark)).toBe(3)
    expect(await relayBackfill(ledger, mark)).toBe(0)
    expect(mark).toHaveBeenCalledTimes(1)
    expect(await ledger.backfilled()).toBe(true)
  })
})

// A duck-typed Firestore, enough for what firestoreLedger and backfillReports call. Docs are plain maps by path.
function fakeDb() {
  const docs = new Map<string, Record<string, unknown>>()
  const ref = (coll: string, id: string) => ({
    id,
    async get() { const d = docs.get(`${coll}/${id}`); return { id, exists: d !== undefined, data: () => (d ? structuredClone(d) : undefined), ref: ref(coll, id) } },
    async set(data: Record<string, unknown>, opts?: { merge?: boolean }) { docs.set(`${coll}/${id}`, opts?.merge ? { ...(docs.get(`${coll}/${id}`) ?? {}), ...structuredClone(data) } : structuredClone(data)) },
  })
  const snapOf = (coll: string, pick: (d: Record<string, unknown>) => boolean, limit = Infinity) => {
    const out = [...docs.entries()].filter(([k, d]) => k.startsWith(`${coll}/`) && pick(d)).slice(0, limit)
      .map(([k, d]) => { const id = k.slice(coll.length + 1); return { id, exists: true, data: () => structuredClone(d), ref: ref(coll, id) } })
    return { empty: out.length === 0, docs: out }
  }
  const db = {
    collection: (coll: string) => ({
      doc: (id: string) => ref(coll, id),
      get: async () => snapOf(coll, () => true),
      where: (field: string, op: '==', value: unknown) => ({ limit: (n: number) => ({ get: async () => snapOf(coll, (d) => op === '==' && d[field] === value, n) }) }),
    }),
  }
  return { db, docs }
}

describe('firestoreLedger keeps what the first family app already wrote', () => {
  const NAMES = { records: 'fy_report_relay', sends: 'fy_report_relay_sends' }

  it('vouches through the sends collection, one doc per <id>__<action>__<digest>', async () => {
    const { db, docs } = fakeDb()
    const l = firestoreLedger(db, NAMES)
    const digest = 'c'.repeat(64)
    await l.recordSend(`${ID1}__file__${digest}`, 1000)
    expect(docs.get(`fy_report_relay_sends/${ID1}__file__${digest}`)).toEqual({ at: 1000 })
    expect(await l.sentAt(`${ID1}__file__${digest}`)).toBe(1000)
    expect(await l.sentAt('nothing')).toBeNull()
    expect(await attest(l, ID1, { action: 'file', digest }, () => 1000 + ATTEST_MS)).toBe(true)
    // A doc the first family app wrote before the switch reads the same way.
    docs.set(`fy_report_relay_sends/${ID2}__status__${digest}`, { at: 5 })
    expect(await attest(l, ID2, { action: 'status', digest }, () => 6)).toBe(true)
    docs.set(`fy_report_relay_sends/${ID2}__file__${digest}`, { at: 'not a number' })
    expect(await attest(l, ID2, { action: 'file', digest }, () => 6)).toBe(false)
  })

  it('keeps each record whole or merged, and lists only the open ones', async () => {
    const { db, docs } = fakeDb()
    const l = firestoreLedger(db, NAMES)
    await l.setRecord(ID1, { repo: REPO, ...ISSUE, open: true, sent: [] })
    await l.setRecord(ID1, { sent: ['f1'] })
    expect(await l.record(ID1)).toEqual({ repo: REPO, ...ISSUE, open: true, sent: ['f1'] })
    expect(await l.record(ID2)).toBeNull()
    await l.setRecord(ID2, { repo: REPO, number: 32, url: 'u', open: true, sent: [] })
    await l.setRecord(ID2, { open: false })
    expect(docs.get(`fy_report_relay/${ID2}`)).toMatchObject({ number: 32, open: false })
    await l.markBackfilled(2)
    expect((await l.openRecords(100)).map((r) => [r.id, r.number])).toEqual([[ID1, 31]])
  })

  it('marks backfill in records/_backfilled, where the first family app looks for it', async () => {
    const { db, docs } = fakeDb()
    const l = firestoreLedger(db, NAMES)
    expect(await l.backfilled()).toBe(false)
    docs.set('fy_report_relay/_backfilled', { at: '2026-12-01T00:00:00.000Z', marked: 4 })
    expect(await l.backfilled()).toBe(true)
    const fresh = fakeDb()
    const l2 = firestoreLedger(fresh.db, NAMES)
    await l2.markBackfilled(7)
    expect(fresh.docs.get('fy_report_relay/_backfilled')).toMatchObject({ marked: 7, at: expect.any(String) })
  })

  it('backfillReports marks only waiting reports with no mark for the relay yet', async () => {
    const { db, docs } = fakeDb()
    const at = (status: string) => [{ status: 'received', by: 'app', at: 'x' }, ...(status === 'received' ? [] : [{ status, by: 'mac', at: 'y' }])]
    docs.set('fy_reports/a', { timeline: at('received'), settled_mo: true })
    docs.set('fy_reports/b', { timeline: at('open') })
    docs.set('fy_reports/c', { timeline: at('received'), [`settled_${RELAY_MAINTAINER}`]: true })
    docs.set('fy_reports/d', { timeline: [{ status: 'with-freeda', by: 'app', at: 'x' }] }) // an old status that means received
    docs.set('fy_reports/e', {}) // no timeline at all reads as received
    const l = firestoreLedger(db, NAMES)
    expect(await relayBackfill(l, () => backfillReports(db, 'fy_reports', RELAY_MAINTAINER))).toBe(3)
    expect(docs.get('fy_reports/a')).toMatchObject({ settled_mo: true, [`settled_${RELAY_MAINTAINER}`]: false })
    expect(docs.get('fy_reports/b')).not.toHaveProperty(`settled_${RELAY_MAINTAINER}`)
    expect(docs.get('fy_reports/c')).toMatchObject({ [`settled_${RELAY_MAINTAINER}`]: true })
    expect(docs.get('fy_reports/d')).toMatchObject({ [`settled_${RELAY_MAINTAINER}`]: false })
    expect(docs.get('fy_reports/e')).toMatchObject({ [`settled_${RELAY_MAINTAINER}`]: false })
    expect(docs.get('fy_report_relay/_backfilled')).toMatchObject({ marked: 3 })
    expect(await relayBackfill(l, () => backfillReports(db, 'fy_reports', RELAY_MAINTAINER))).toBe(0)
  })

  it('runs a whole pass over Firestore the way it runs over memory', async () => {
    const { db, docs } = fakeDb()
    ledger = firestoreLedger(db, NAMES)
    await send(ID1)
    expect(await relayPass(deps())).toEqual({ [ID1]: 'filed' })
    expect(docs.get(`fy_report_relay/${ID1}`)).toEqual({ repo: REPO, ...ISSUE, open: true, sent: [] })
    filer.status.mockResolvedValueOnce([{ repo: REPO, number: 31, status: 'done' }])
    expect(await relayStatusPass(deps())).toEqual({ [ID1]: 'done' })
    expect(docs.get(`fy_report_relay/${ID1}`)).toMatchObject({ open: false })
  })
})
