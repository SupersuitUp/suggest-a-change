'use client'
// THE LIBRARY'S PARTS, for an app on @supersuit/components (an optional peer; this is the only file that imports it).
// Pass `parts: libraryParts` in the adapters and the screens with a slot draw with the library's own components.
// The client entry never imports the library: the library's voice field imports this package's recorder, and a host
// that brings its own tokens (and no library) must keep working.
import { EmptyState } from '@supersuit/components/empty-state'
import '@supersuit/components/empty-state/styles.css'
import type { Parts } from '../client/adapters.ts'

export const libraryParts: Parts = {
  Empty: ({ title, line, action }) => <EmptyState title={title} line={line} action={action} />,
}
