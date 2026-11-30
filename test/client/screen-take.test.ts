// @vitest-environment jsdom
// THE SCREEN TAKE: the two switches become exactly two capture calls; every second lands in IndexedDB as it is
// made (the voice take's format, so a closed tab is recovered the same way); the browser's own "Stop sharing"
// ends the take; a refused microphone stops the screen too. Moved here from the Helm template (#7) with its tests, so
// the screen take and the voice take share one chunk loop (recordStream) and cannot drift.
import { expect, it } from 'vitest'
import { recordStream } from '../../src/client/recorder.ts'
import { canRecordScreen, captureRequests, pickVideoMime, isBlackFrame, startScreenTake, screenMetaKey } from '../../src/client/screen-take.ts'

function memStore() {
  const m = new Map<string, unknown>()
  return { m, put: async (s: string, k: string, v: unknown) => { m.set(`${s}/${k}`, v) }, del: async (s: string, k: string) => { m.delete(`${s}/${k}`) }, get: async (s: string, k: string) => m.get(`${s}/${k}`), all: async () => [] }
}
class FakeTrack { stopped = false; listeners: Record<string, () => void> = {}; kind: string; constructor(kind: string) { this.kind = kind }
  stop() { this.stopped = true } getSettings() { return { displaySurface: 'window' } } addEventListener(e: string, f: () => void) { this.listeners[e] = f } }
class FakeStream { t: FakeTrack[]; constructor(t: FakeTrack[]) { this.t = t } getTracks() { return this.t } getVideoTracks() { return this.t.filter((x) => x.kind === 'video') } getAudioTracks() { return this.t.filter((x) => x.kind === 'audio') } }
class FakeRecorder { static last: FakeRecorder; mimeType = 'video/webm;codecs=vp9,opus'; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; started = 0
  stream: FakeStream; opts: unknown
  constructor(stream: FakeStream, opts: unknown) { this.stream = stream; this.opts = opts; FakeRecorder.last = this } start(ms: number) { this.started = ms } stop() { this.onstop?.() } }

it('the microphone switch decides whether the microphone is asked for at all', () => {
  expect(captureRequests({ mic: true }).user).toEqual({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  expect(captureRequests({ mic: false }).user).toBeNull()
  expect(captureRequests({ mic: true }).display).toMatchObject({ video: { frameRate: { ideal: 30, max: 30 } }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' })
})

// Regression guard (T8, cannot go red on this code): the operator picks a window, a tab or the whole screen in the
// browser's own picker; the request never forces one surface.
it('the screen choice is never forced', () => {
  for (const mic of [true, false]) expect(captureRequests({ mic }).display).not.toHaveProperty('video.displaySurface')
})

it('picks the first video type the browser records', () => {
  expect(pickVideoMime((m) => m === 'video/webm')).toBe('video/webm')
  expect(pickVideoMime((m) => m === 'video/mp4')).toBe('video/mp4')
  expect(pickVideoMime(() => false)).toBe('')
})

it('a black first frame is seen; a real one is not', () => {
  expect(isBlackFrame(new Uint8ClampedArray(4 * 100))).toBe(true)
  expect(isBlackFrame(new Uint8ClampedArray(4 * 100).fill(200))).toBe(false)
})

it('records the screen and the microphone into one stream, a chunk a second, written as they come', async () => {
  const store = memStore()
  const screen = new FakeTrack('video'), voice = new FakeTrack('audio')
  const calls: string[] = []
  const media = { getDisplayMedia: async () => { calls.push('display'); return new FakeStream([screen]) as never }, getUserMedia: async () => { calls.push('user'); return new FakeStream([voice]) as never } }
  const take = await startScreenTake(store as never, 'screen:abc', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  expect(calls).toEqual(['display', 'user'])
  expect(FakeRecorder.last.started).toBe(1000)
  expect(FakeRecorder.last.stream.getTracks()).toEqual([screen, voice])
  expect(take.surface).toBe('window')
  FakeRecorder.last.ondataavailable!({ data: new Blob(['a']) })
  await new Promise((r) => setTimeout(r, 0))
  expect(store.m.has('blobs/screen:abc#00000')).toBe(true)
  expect((store.m.get('kv/rec:screen:abc') as { questionId: string }).questionId).toBe('screen')
  const done = await take.stop()
  expect(done.blob.type).toBe('video/webm;codecs=vp9,opus')
  expect(screen.stopped && voice.stopped).toBe(true)
  expect(store.m.has('kv/rec:screen:abc')).toBe(false)
})

it('the browser bar "Stop sharing" ends the take the same way', async () => {
  const screen = new FakeTrack('video')
  const take = await startScreenTake(memStore() as never, 'screen:b', { mic: false }, { media: { getDisplayMedia: async () => new FakeStream([screen]) as never, getUserMedia: async () => { throw new Error('not asked') } }, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  let ended = false
  take.onEnded(() => { ended = true })
  screen.listeners.ended()
  expect(ended).toBe(true)
})

it('a refused microphone stops the screen share and says so', async () => {
  const screen = new FakeTrack('video')
  const media = { getDisplayMedia: async () => new FakeStream([screen]) as never, getUserMedia: async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }) } }
  await expect(startScreenTake(memStore() as never, 'screen:c', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })).rejects.toMatchObject({ message: 'denied', where: 'mic' })
  expect(screen.stopped).toBe(true)
})

// Robustness (Task 8 review, fixed in Task 9 where the record page first calls it).
const both = () => { const screen = new FakeTrack('video'), voice = new FakeTrack('audio')
  return { screen, voice, media: { getDisplayMedia: async () => new FakeStream([screen]) as never, getUserMedia: async () => new FakeStream([voice]) as never } } }

it('a recorder that cannot be made releases the screen and the microphone', async () => {
  const { screen, voice, media } = both()
  class Broken { constructor() { throw new Error('no recorder') } }
  await expect(startScreenTake(memStore() as never, 'screen:d', { mic: true }, { media, Recorder: Broken as never, Stream: FakeStream as never })).rejects.toThrow('no recorder')
  expect(screen.stopped && voice.stopped).toBe(true)
})

it('a database that cannot be written releases the screen and the microphone', async () => {
  const { screen, voice, media } = both()
  const store = { ...memStore(), put: async () => { throw new Error('quota') } }
  await expect(startScreenTake(store as never, 'screen:e', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })).rejects.toThrow('quota')
  expect(screen.stopped && voice.stopped).toBe(true)
})

it('stop twice ends the take once and writes it once', async () => {
  const { media } = both()
  const store = memStore()
  const puts: string[] = []
  const counted = { ...store, put: async (s: string, k: string, v: unknown) => { puts.push(`${s}/${k}`); return store.put(s, k, v) } }
  class SlowRecorder extends FakeRecorder { stop() { setTimeout(() => this.onstop?.(), 0) } }
  const take = await startScreenTake(counted as never, 'screen:f', { mic: true }, { media, Recorder: SlowRecorder as never, Stream: FakeStream as never })
  const [a, b] = await Promise.race([Promise.all([take.stop(), take.stop()]), new Promise<never>((_, no) => setTimeout(() => no(new Error('hung')), 500))])
  expect(a).toBe(b)
  expect(puts.filter((p) => p === 'blobs/screen:f')).toHaveLength(1)
})

it('a share that ended before onEnded was set still ends the take', async () => {
  const { screen, media } = both()
  const take = await startScreenTake(memStore() as never, 'screen:g', { mic: false }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  screen.listeners.ended()
  let ended = false
  take.onEnded(() => { ended = true })
  expect(ended).toBe(true)
})

it('a recorder that cannot start releases the screen and the microphone, and leaves no take behind', async () => {
  const { screen, voice, media } = both()
  const store = memStore()
  class NoStart extends FakeRecorder { start() { throw new Error('cannot start') } }
  await expect(startScreenTake(store as never, 'screen:h', { mic: true }, { media, Recorder: NoStart as never, Stream: FakeStream as never })).rejects.toThrow('cannot start')
  expect(screen.stopped && voice.stopped).toBe(true)
  expect(store.m.has('kv/rec:screen:h')).toBe(false)
})

it('a share already ended when the take starts ends it as soon as onEnded is set', async () => {
  const { screen, media } = both()
  Object.assign(screen, { readyState: 'ended' })
  const take = await startScreenTake(memStore() as never, 'screen:i', { mic: false }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  let ended = false
  take.onEnded(() => { ended = true })
  expect(ended).toBe(true)
})

it('a take that cannot be written at the end is refused, not left hanging', async () => {
  const { media } = both()
  const store = memStore()
  const failing = { ...store, put: async (s: string, k: string, v: unknown) => { if (s === 'blobs' && k === 'screen:j') throw new Error('disk full'); return store.put(s, k, v) } }
  const take = await startScreenTake(failing as never, 'screen:j', { mic: false }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  await expect(Promise.race([take.stop(), new Promise((_, no) => setTimeout(() => no(new Error('hung')), 500))])).rejects.toThrow('disk full')
})

it('I-3: the take keeps its microphone and surface in kv beside its blob, through stop; cancel removes them', async () => {
  const { media } = both()
  const store = memStore()
  const take = await startScreenTake(store as never, 'screen:k', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  expect(store.m.get(`kv/${screenMetaKey('screen:k')}`)).toEqual({ mic: true, surface: 'window' })
  await take.stop()
  // The page drops it with the blob (record.tsx); a closed tab's recoverTakes leaves it for the record page to read.
  expect(store.m.get(`kv/${screenMetaKey('screen:k')}`)).toEqual({ mic: true, surface: 'window' })
  const quiet = memStore()
  const off = await startScreenTake(quiet as never, 'screen:l', { mic: false }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  expect(quiet.m.get(`kv/${screenMetaKey('screen:l')}`)).toEqual({ mic: false, surface: 'window' })
  await off.cancel()
  expect(quiet.m.has(`kv/${screenMetaKey('screen:l')}`)).toBe(false)
})

it('a take that cannot start leaves no settings record behind', async () => {
  const { media } = both()
  const store = memStore()
  class NoStart extends FakeRecorder { start() { throw new Error('cannot start') } }
  await expect(startScreenTake(store as never, 'screen:m', { mic: true }, { media, Recorder: NoStart as never, Stream: FakeStream as never })).rejects.toThrow('cannot start')
  expect(store.m.has(`kv/${screenMetaKey('screen:m')}`)).toBe(false)
})

// iPhone and iPad browsers (and Android phone browsers) have no getDisplayMedia: the page must not offer Record there.
it('a browser can record the screen only with getDisplayMedia and MediaRecorder', () => {
  const MediaRecorder = class {}
  const navigator = (md: object | undefined) => (md ? { mediaDevices: md } : {}) as Navigator
  expect(canRecordScreen({ navigator: navigator({ getDisplayMedia: async () => ({}) }), MediaRecorder })).toBe(true)
  expect(canRecordScreen({ navigator: navigator({ getUserMedia: async () => ({}) }), MediaRecorder })).toBe(false)
  expect(canRecordScreen({ navigator: navigator(undefined), MediaRecorder })).toBe(false)
  expect(canRecordScreen({ MediaRecorder })).toBe(false)
  expect(canRecordScreen({ navigator: navigator({ getDisplayMedia: async () => ({}) }) })).toBe(false)
})

// An operator's iPhone (2026-11-11): iOS Safari HAS getDisplayMedia and refuses it on use, so the feature test alone
// still showed Record there. Phones and tablets are told apart by what they are, desktops keep Record.
it('a phone or tablet never offers Record, even when its browser has getDisplayMedia', () => {
  const MediaRecorder = class {}
  const nav = (userAgent: string, more: object = {}) => ({ mediaDevices: { getDisplayMedia: async () => ({}) }, userAgent, platform: '', maxTouchPoints: 0, ...more }) as unknown as Navigator
  const can = (n: Navigator) => canRecordScreen({ navigator: n, MediaRecorder })
  expect(can(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'))).toBe(false)
  expect(can(nav('Mozilla/5.0 (iPod touch; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148'))).toBe(false)
  expect(can(nav('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'))).toBe(false)
  // iPadOS Safari in desktop mode says it is a Mac; only its touch points give it away.
  const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
  expect(can(nav(ipadDesktop, { platform: 'MacIntel', maxTouchPoints: 5 }))).toBe(false)
  expect(can(nav('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'))).toBe(false)
  expect(can(nav('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36', { userAgentData: { mobile: true } }))).toBe(false)
  // Desktops keep Record: Chrome on a Mac and Windows, and Safari on a Mac (no touch points).
  expect(can(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', { platform: 'MacIntel', userAgentData: { mobile: false } }))).toBe(true)
  expect(can(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', { platform: 'Win32', userAgentData: { mobile: false } }))).toBe(true)
  expect(can(nav(ipadDesktop, { platform: 'MacIntel', maxTouchPoints: 0 }))).toBe(true)
})

// A 20-minute take at the recorder's 2.5 Mb/s video and 64 kb/s sound is about 385 MB. Every second is already in the
// phone's database as it is made, so the page must not also hold every second in memory: the finished take is put
// together from the database's own copies, and only a second whose write failed is kept in memory.
it('a long take is put together from the database at the end, not from seconds held in memory', async () => {
  const { media } = both()
  const store = memStore()
  let failNext = false
  const flaky = { ...store, put: async (s: string, k: string, v: unknown) => { if (failNext && s === 'blobs' && k.includes('#')) { failNext = false; throw new Error('busy') } return store.put(s, k, v) } }
  const take = await startScreenTake(flaky as never, 'screen:m2', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  const rec = FakeRecorder.last
  rec.ondataavailable!({ data: new Blob(['first ']) })
  failNext = true
  rec.ondataavailable!({ data: new Blob(['second ']) })
  rec.ondataavailable!({ data: new Blob(['third']) })
  await new Promise((r) => setTimeout(r, 0))
  // The database's copy of a second is what the take is made from: change it there and the take changes.
  store.m.set('blobs/screen:m2#00000', new Blob(['FIRST ']))
  const done = await take.stop()
  expect(await done.blob.text()).toBe('FIRST second third')
  expect(store.m.has('blobs/screen:m2#00000')).toBe(false)
  expect(store.m.has('blobs/screen:m2#00002')).toBe(false)
})

// A second whose write succeeded but that the database no longer returns (evicted, or cleared by another tab) would
// leave a hole in the video. The stop refuses instead, and leaves every stored second and the rec: record in place,
// so the take is offered back as a recovered take rather than saved with a second missing.
it('a second the database lost after its write succeeded fails the stop and keeps the take for recovery', async () => {
  const { media } = both()
  const store = memStore()
  const take = await startScreenTake(store as never, 'screen:gap', { mic: true }, { media, Recorder: FakeRecorder as never, Stream: FakeStream as never })
  const rec = FakeRecorder.last
  rec.ondataavailable!({ data: new Blob(['first ']) })
  rec.ondataavailable!({ data: new Blob(['second ']) })
  rec.ondataavailable!({ data: new Blob(['third']) })
  await new Promise((r) => setTimeout(r, 0))
  store.m.delete('blobs/screen:gap#00001')
  await expect(take.stop()).rejects.toThrow(/second 2/)
  expect(store.m.has('blobs/screen:gap')).toBe(false)
  expect(store.m.has('blobs/screen:gap#00000')).toBe(true)
  expect(store.m.has('blobs/screen:gap#00002')).toBe(true)
  expect(store.m.has('kv/rec:screen:gap')).toBe(true)
})

// #7: the one chunk loop both takes run on. `keep: 'memory'` (the voice take: small) holds each second as well as
// writing it; `keep: 'database'` (the screen take: large) holds only a second whose write failed.
it('recordStream writes the voice take\'s record format, and keeps seconds in memory only when asked', async () => {
  for (const keep of ['memory', 'database'] as const) {
    const store = memStore()
    let released = 0
    const rec = new FakeRecorder(new FakeStream([]), undefined)
    rec.mimeType = ''
    const take = await recordStream(store as never, 'k', { recorder: rec as never, questionId: 'q', fallbackType: 'audio/webm', release: () => { released++ }, keep })
    expect(rec.started).toBe(1000)
    expect(store.m.get('kv/rec:k')).toMatchObject({ questionId: 'q', mime: 'audio/webm' })
    rec.ondataavailable!({ data: new Blob(['one ']) })
    rec.ondataavailable!({ data: new Blob(['two']) })
    await new Promise((r) => setTimeout(r, 0))
    expect([...store.m.keys()].filter((k) => k.startsWith('blobs/'))).toEqual(['blobs/k#00000', 'blobs/k#00001'])
    // Change the database's copy: a database take reads it, a memory take does not.
    store.m.set('blobs/k#00000', new Blob(['ONE ']))
    const [a, b] = await Promise.all([take.stop(), take.stop()])
    expect(a).toBe(b)
    expect(await a.blob.text()).toBe(keep === 'memory' ? 'one two' : 'ONE two')
    expect(a.blob.type).toBe('audio/webm')
    expect(released).toBe(1)
    expect([...store.m.keys()].sort()).toEqual(['blobs/k'])
  }
})
