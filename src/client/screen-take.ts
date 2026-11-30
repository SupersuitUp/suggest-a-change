// A SCREEN TAKE: the browser's own screen picker (one window, one tab or the whole screen; the browser asks every time,
// so nothing keeps a standing grant), plus the microphone when its switch is on, recorded into one file. It runs on the
// voice take's chunk loop (recordStream), so a closed tab's screen take is made whole by recoverTakes like any other.
// Moved here from the Helm template's own copy (#7) so the two loops cannot drift.
import type { Store } from './idb.ts'
import { recordStream, type Recorded } from './recorder.ts'

export const SCREEN_PREFIX = 'screen:'
/** The take's own settings, kept in kv beside its blob until the page drops the blob. recoverTakes deletes the
 *  `rec:` record when it makes a closed tab's take whole, so a recovered take reads its microphone and surface here. */
export const screenMetaKey = (key: string) => `screenmeta:${key}`
export interface ScreenMeta { mic: boolean; surface: string | null }
export interface ScreenSettings { mic: boolean }

export function captureRequests(s: ScreenSettings): { display: DisplayMediaStreamOptions; user: MediaStreamConstraints | null } {
  return {
    display: { video: { frameRate: { ideal: 30, max: 30 } }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', monitorTypeSurfaces: 'include' } as DisplayMediaStreamOptions,
    user: s.mic ? { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } } : null,
  }
}

/** A phone or a tablet: none of them can share a screen, though iOS Safari has getDisplayMedia and only refuses
 *  it on use. iPadOS Safari in desktop mode says it is a Mac, so its touch points give it away. */
export function isPhoneOrTablet(n: Navigator | undefined): boolean {
  if (!n) return false
  if ((n as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile === true) return true
  const ua = String(n.userAgent ?? '')
  if (/iPhone|iPod|iPad|Android/i.test(ua)) return true
  return n.platform === 'MacIntel' && (n.maxTouchPoints ?? 0) > 1
}

/** True only where the browser can share a screen and record it. On a phone or a tablet a page shows a card
 *  instead of a Record button that cannot work. */
export function canRecordScreen(env: { navigator?: Navigator; MediaRecorder?: unknown } = globalThis): boolean {
  return typeof env.navigator?.mediaDevices?.getDisplayMedia === 'function' && typeof env.MediaRecorder === 'function' && !isPhoneOrTablet(env.navigator)
}

const supported = (m: string) => typeof MediaRecorder !== 'undefined' && !!MediaRecorder.isTypeSupported?.(m)
export function pickVideoMime(isSupported: (m: string) => boolean = supported): string {
  for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']) if (isSupported(m)) return m
  return ''
}

/** Nearly every sampled pixel black: some Windows apps hand the browser a black window. */
export function isBlackFrame(rgba: Uint8ClampedArray, threshold = 16, share = 0.98): boolean {
  let dark = 0, n = 0
  for (let i = 0; i + 2 < rgba.length; i += 16) { n++; if (rgba[i] < threshold && rgba[i + 1] < threshold && rgba[i + 2] < threshold) dark++ }
  return n > 0 && dark / n >= share
}

type Media = { getDisplayMedia(o: DisplayMediaStreamOptions): Promise<MediaStream>; getUserMedia(c: MediaStreamConstraints): Promise<MediaStream> }
export interface ScreenTake { started: number; surface: string | null; preview: MediaStream; stop(): Promise<Recorded>; cancel(): Promise<void>; onEnded(fn: () => void): void }

export async function startScreenTake(store: Store, key: string, s: ScreenSettings, deps: { media?: Media; Recorder?: typeof MediaRecorder; Stream?: typeof MediaStream } = {}): Promise<ScreenTake> {
  const media = deps.media ?? (navigator.mediaDevices as unknown as Media)
  const Recorder = deps.Recorder ?? MediaRecorder
  const Stream = deps.Stream ?? MediaStream
  const req = captureRequests(s)
  const display = await media.getDisplayMedia(req.display)
  let voice: MediaStream | null = null
  if (req.user) {
    // Tagged, so the page can say which permission was refused: the screen and the microphone have different fixes.
    try { voice = await media.getUserMedia(req.user) } catch (e) { display.getTracks().forEach((t) => t.stop()); throw Object.assign(e as object, { where: 'mic' }) }
  }
  const release = () => { display.getTracks().forEach((t) => t.stop()); voice?.getTracks().forEach((t) => t.stop()) }
  // Anything that throws before the take is running gives the screen and the microphone back: a share left open
  // keeps the browser's sharing bar up with nothing recording behind it.
  let rec: MediaRecorder, mime: string
  try {
    const surface = ((display.getVideoTracks()[0]?.getSettings?.() ?? {}) as { displaySurface?: string }).displaySurface ?? null
    await store.put('kv', screenMetaKey(key), { mic: !!voice, surface } satisfies ScreenMeta)
    const stream = new Stream([...display.getVideoTracks(), ...(voice?.getAudioTracks() ?? [])])
    mime = pickVideoMime()
    rec = new Recorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 64_000 } : undefined)
  } catch (e) { release(); await store.del('kv', screenMetaKey(key)).catch(() => {}); throw e }
  // Each second goes to the database as it is made and is not kept here (keep: 'database').
  let take: Awaited<ReturnType<typeof recordStream>>
  try { take = await recordStream(store, key, { recorder: rec, questionId: 'screen', fallbackType: mime || 'video/webm', release, keep: 'database' }) }
  catch (e) { await store.del('kv', screenMetaKey(key)).catch(() => {}); throw e }
  // Latched: a share the operator ended before the page set its handler still ends the take.
  let ended: (() => void) | null = null
  let endedEarly = false
  const track = display.getVideoTracks()[0]
  track?.addEventListener('ended', () => { if (ended) ended(); else endedEarly = true })
  if (track?.readyState === 'ended') endedEarly = true
  return {
    started: take.started,
    surface: ((track?.getSettings?.() ?? {}) as { displaySurface?: string }).displaySurface ?? null,
    preview: display,
    onEnded(fn) { ended = fn; if (endedEarly) { endedEarly = false; fn() } },
    stop: take.stop,
    async cancel() { await take.cancel(); await store.del('kv', screenMetaKey(key)) },
  }
}
