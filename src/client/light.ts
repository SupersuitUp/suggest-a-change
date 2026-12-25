// THE LIGHT DOOR: what an app's first screen may need (the entry, the news, the stores), with none of the screens a tap
// opens. Some builds keep every module a door names, used or not, so leaving the sheet unused in `./client` was not enough:
// this door never names it. `<LazySuggestSheet>` fetches it after the first paint.
export * from './idb.ts'
export * from './op-id.ts'
export * from './outbox.ts'
export * from './recorder.ts'
export * from './screen-take.ts'
export * from './drafts.ts'
export * from './reports.ts'
export * from './words.ts'
export * from './adapters.ts'
export * from './toast.tsx'
export * from './entry.tsx'
export { LazySuggestSheet, loadSheet, usePreloadSheet } from './lazy-sheet.tsx'
export { seenStatuses, markSeen, moved, onSeen, seenKey, type Seen } from './seen.ts'
export { refreshIdentity } from './runtime.ts'
export { collectContext, installContextListeners, contextTrail, resetContext, parseUserAgent, withoutQueries, contextOff, CONTEXT_KEYS } from './context.ts'
export type { ContextItem, AppContextItem, ReportContext, Trail, CollectOptions, ContextKey } from './context.ts'
