// A take, recorded on the phone and written to the phone's database AS IT IS MADE: every second of
// sound is a chunk in IndexedDB, so a closed app, a call coming in or a dead battery mid-take loses
// at most the last second. `recoverTakes` turns any take that was never stopped back into a whole
// take on the next open.
import type { Store } from './idb.ts'

export function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const m of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']) if (MediaRecorder.isTypeSupported?.(m)) return m
  return ''
}

interface Meta { questionId: string; mime: string; startedAt: number; beatAt?: number }

/**
 * A take whose last second landed this recently is LIVE in some page, never abandoned. Two tabs
 * share one IndexedDB, so a second tab opening while the first records would otherwise "recover"
 * the first tab's take mid-recording: delete its marker and chunks, and leave every second said
 * after that with no marker, lost if that tab then dies (freedom-app-template#1). Each second of a
 * take refreshes `beatAt`, so a take nobody is recording goes quiet within a second and is made
 * whole on the next open after this window. Chunks arrive every 1000 ms; the margin covers a busy
 * main thread.
 */
export const LIVE_TAKE_MS = 5000
export interface Recorded { key: string; blob: Blob; ms: number }

/** A take running on a recorder: one stop (however many callers) and one cancel. */
export interface StreamTake { started: number; stop(): Promise<Recorded>; cancel(): Promise<void> }
export interface RecordStreamOptions {
  /** Made by the caller over whatever it captures (a microphone, a screen and a microphone). Not started yet. */
  recorder: MediaRecorder
  /** Who owns the take, for recoverTakes' `claim`. */
  questionId: string
  /** The type when the recorder does not say one. */
  fallbackType: string
  /** Gives the capture back (stops the tracks); called once, on stop, cancel or a failed start. */
  release(): void
  /** 'memory' holds every second as well as writing it (a voice take: small). 'database' holds only a second whose
   *  write failed and puts the take together from the database's own copies at the end (a screen take: a 20-minute
   *  one is hundreds of MB, too much for a tab). Default 'memory'. */
  keep?: 'memory' | 'database'
}

/**
 * THE CHUNK LOOP every take runs on (the voice take here, the screen take in screen-take.ts): the `rec:<key>` record
 * in kv, each second written to `blobs` as `<key>#00000...` as it arrives, a heartbeat on that record each second
 * (LIVE_TAKE_MS), and at the stop the whole take as `<key>` with the seconds and the record removed. recoverTakes reads
 * this format, so a take of either kind that a closed tab left is made whole the same way. Anything that fails before
 * the take is running releases the capture and leaves no record. A second whose write succeeded but that the database
 * no longer returns fails the stop and leaves the take for recovery rather than saving it with a hole.
 */
export async function recordStream(store: Store, key: string, o: RecordStreamOptions): Promise<StreamTake> {
  const rec = o.recorder
  const type = rec.mimeType || o.fallbackType
  const started = Date.now()
  const meta: Meta = { questionId: o.questionId, mime: type, startedAt: started, beatAt: started }
  let released = false
  const release = () => { if (!released) { released = true; o.release() } }
  try { await store.put('kv', `rec:${key}`, meta) } catch (e) { release(); throw e }
  const chunkKey = (i: number) => `${key}#${String(i).padStart(5, '0')}`
  const inMemory = (o.keep ?? 'memory') === 'memory'
  let count = 0
  const writes: Promise<void>[] = []
  const held: Promise<Blob | null>[] = []
  rec.ondataavailable = (e: BlobEvent) => {
    if (!e.data?.size) return
    const data: Blob = e.data
    held.push(store.put('blobs', chunkKey(count++), data).then(() => (inMemory ? data : null), () => data))
    // The heartbeat another tab's recovery reads (LIVE_TAKE_MS).
    writes.push(store.put('kv', `rec:${key}`, { ...meta, beatAt: Date.now() }).catch(() => {}))
  }
  try { rec.start(1000) } catch (e) { release(); await store.del('kv', `rec:${key}`).catch(() => {}); throw e }
  const assemble = async () => {
    const parts: Blob[] = []
    const kept = await Promise.all(held)
    for (let i = 0; i < kept.length; i++) {
      const part = kept[i] ?? ((await store.get('blobs', chunkKey(i))) as Blob | undefined)
      if (!part) throw new Error(`second ${i + 1} of the take is missing from the browser's database`)
      parts.push(part)
    }
    return new Blob(parts, { type })
  }
  const drop = async () => { await Promise.all([...writes, ...held]); for (let i = 0; i < count; i++) await store.del('blobs', chunkKey(i)); await store.del('kv', `rec:${key}`) }
  let stopping: Promise<Recorded> | null = null
  return {
    started,
    stop: () => stopping ??= new Promise<Recorded>((resolve, reject) => {
      rec.onstop = async () => {
        release()
        try {
          await Promise.all(writes)
          const blob = await assemble()
          await store.put('blobs', key, blob)
          await drop()
          resolve({ key, blob, ms: Date.now() - started })
        } catch (e) { reject(e) }
      }
      try { rec.stop() } catch { rec.onstop?.(new Event('stop')) }
    }),
    async cancel() {
      rec.ondataavailable = null
      rec.onstop = null
      try { rec.stop() } catch { /* already stopped */ }
      release()
      await drop()
    },
  }
}

export async function startTake(store: Store, key: string, questionId: string) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const mime = pickMime()
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64_000 } : undefined)
  const meter = makeMeter(stream)
  const release = () => { meter?.close(); stream.getTracks().forEach((t) => t.stop()) }
  const take = await recordStream(store, key, { recorder: rec, questionId, fallbackType: mime || 'audio/webm', release })
  return {
    ...take,
    /** The input's loudness now, 0 to 1 (RMS of the waveform), or null where the browser cannot measure it. */
    level: (): number | null => meter?.level() ?? null,
  }
}

/** The live input level through an AnalyserNode. Null when there is no Web Audio (tests, old browsers):
 *  the take still records, only the level ring and the no-speech warning are skipped. */
function makeMeter(stream: MediaStream): { level(): number; close(): void } | null {
  const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try {
    const ctx = new AC()
    const src = ctx.createMediaStreamSource(stream)
    const an = ctx.createAnalyser()
    an.fftSize = 1024
    src.connect(an)
    const buf = new Float32Array(an.fftSize)
    // iOS starts an AudioContext suspended outside a gesture; this one is made inside the tap.
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    return {
      level() {
        an.getFloatTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
        return Math.min(1, Math.sqrt(sum / buf.length))
      },
      close() { try { src.disconnect(); void ctx.close() } catch { /* already closed */ } },
    }
  } catch { return null }
}

/** Takes the app was closed in the middle of, made whole again. */
/** `claim` limits the recovery to takes the caller owns (by question id); the rest are left exactly as they are for their owner. */
/** A take still beating (another tab recording it, LIVE_TAKE_MS) is left exactly as it is; it is recovered on an open after it goes quiet. */
export async function recoverTakes(store: Store, claim?: (questionId: string) => boolean,
  { now = Date.now(), liveMs = LIVE_TAKE_MS }: { now?: number; liveMs?: number } = {}): Promise<{ questionId: string; key: string; ms: number }[]> {
  const out: { questionId: string; key: string; ms: number }[] = []
  // By prefix: this runs before the first paint, and `kv` also holds every saved view.
  const metas = (await store.all<Meta>('kv', 'rec:')).filter((r) => r.key.startsWith('rec:'))
  if (!metas.length) return out
  const blobs = await store.all<Blob>('blobs')
  for (const { key: metaKey, value: m } of metas) {
    if (claim && !claim(m.questionId)) continue
    const beat = Number(m.beatAt ?? m.startedAt)
    if (Number.isFinite(beat) && now - beat < liveMs) continue
    const key = metaKey.slice(4)
    const parts = blobs.filter((b) => b.key.startsWith(`${key}#`)).sort((a, b) => a.key.localeCompare(b.key))
    if (parts.length) {
      await store.put('blobs', key, new Blob(parts.map((p) => p.value), { type: m.mime }))
      for (const p of parts) await store.del('blobs', p.key)
      out.push({ questionId: m.questionId, key, ms: parts.length * 1000 })
    }
    await store.del('kv', metaKey)
  }
  return out
}
