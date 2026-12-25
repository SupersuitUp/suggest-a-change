// The sheet, My suggestions, one suggestion and a toast, as two kinds of host hold them, by day and by night (the look
// follows the device). Nothing here is real, and nothing leaves the page. Run it: npm run demo
//   ?look=library&app=terracotta|fern   an app on @supersuit/components: its theme, library.css, the library's parts
//   ?look=own                           a host with its own tokens and none of the library's styles
//   &screen=empty|mine|sheet|detail|toast   (the button at the top opens the sheet, as an app's menu does)
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { appTheme, type AppColors } from '@supersuit/components/theme'
import type { Adapters } from '../src/client/adapters.ts'
import type { Summary } from '../src/client/reports.ts'
import { MySuggestions } from '../src/client/mine.tsx'
import { SuggestSheet } from '../src/client/sheet.tsx'
import { SuggestionDetail } from '../src/client/detail.tsx'
import { toast, Toasts } from '../src/client/toast.tsx'
import { libraryParts } from '../src/library/index.tsx'
import '../src/client/styles.css'

const q = new URLSearchParams(location.search)
const look = q.get('look') ?? 'library'
const screen = q.get('screen') ?? 'mine'
const apps: Record<string, { c: AppColors; display?: string }> = {
  terracotta: { c: { bg: '#FBF7F2', ink: '#2B2320', muted: '#8A7F78', accent: '#D9825B', hairline: '#EFE7DE' }, display: 'Georgia, serif' },
  fern: { c: { bg: '#F6F4EE', ink: '#1F2422', muted: '#7C817E', accent: '#2F6B5A', hairline: '#E8E4DA' } },
}
const style = document.createElement('style')
if (look === 'library') {
  await import('../src/library/library.css')
  const app = apps[q.get('app') ?? 'terracotta'] ?? apps.terracotta
  style.textContent = appTheme(app.c, app.display ? { display: app.display } : {}) + 'body { background: var(--background); color: var(--foreground); }'
} else {
  // A host that sets the documented tokens itself, for its own two looks, and has none of the library's roles.
  style.textContent = `:root { --sac-fg: #14181f; --sac-bg: #ffffff; --sac-muted: #5b6472; --sac-border: #d5dae1; --sac-accent: #2456d6; --sac-accent-fg: #ffffff; --sac-focus: #2456d6; }
    @media (prefers-color-scheme: dark) { :root { --sac-fg: #e9edf3; --sac-bg: #161a21; --sac-surface: #1d222b; --sac-muted: #98a2b3; --sac-border: #2c3340; --sac-accent: #7ea2ff; --sac-accent-fg: #0d1220; --sac-danger: #ff8a80; --sac-focus: #7ea2ff; --sac-backdrop: rgba(0, 0, 0, 0.6); } }
    body { background: var(--sac-bg); color: var(--sac-fg); }`
}
document.head.appendChild(style)

const day = (n: number) => Date.now() - n * 86400000
const issue = (number: number) => ({ repo: 'acme/notes', number, url: `https://example.com/acme/notes/issues/${number}` })
const rows: Summary[] = [
  { id: 'r1', status: 'open', at: day(0.2), words: 'The photo grid jumps when a new picture loads. Could it hold its place?', issue: issue(41) },
  { id: 'r2', status: 'received', at: day(1), words: 'A bigger Send button on the reply box, please.' },
  { id: 'r3', status: 'held', at: day(2), words: 'Let me pin one note to the top of the list.' },
  { id: 'r4', status: 'open', at: day(4), words: 'Dark look: the date under each note is hard to read.', issue: issue(38) },
  { id: 'r5', status: 'done', at: day(9), words: 'Search should find a word inside a voice note.', issue: issue(30) },
]
const adapters: Adapters = {
  identity: async () => ({ account: 'sam', role: 'member', name: 'Sam' }),
  store: {
    async submit() { return 'done' }, async uploadPart() { return 'done' }, async append() { return 'done' },
    async mine() { return screen === 'empty' ? [] : rows },
    async one(id) { return { ...(rows.find((r) => r.id === id) ?? rows[0]), kind: 'change', where: { screen: 'Photos' } } },
  },
  words: { app: `demo-${look}-${screen}`, owner: 'Alex' },
  about: { app: 'notes', version: '1.2.3' },
  ...(look === 'library' ? { parts: libraryParts } : {}),
}
const where = { screen: 'Photos', route: '/photos' }

function Page() {
  const [open, setOpen] = useState(screen === 'sheet')
  return (
    <main style={{ maxWidth: '64rem', margin: '0 auto', padding: '24px 16px 96px' }}>
      {/* An app opens the sheet from its own menu; this button stands in for it. */}
      {screen === 'detail' ? null : <p style={{ margin: '0 0 16px' }}><button type="button" className="sac-button" data-demo-open="" onClick={() => setOpen(true)}>Suggest a change</button></p>}
      {screen === 'detail' ? <SuggestionDetail adapters={adapters} id="r1" /> : <MySuggestions adapters={adapters} />}
      {open ? <SuggestSheet adapters={adapters} where={where} onClose={() => setOpen(false)} onMine={() => setOpen(false)} /> : null}
      <Toasts />
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Page />)
if (screen === 'toast') setTimeout(() => { toast({ text: 'Your suggestion about the photo grid is now an issue.', ms: 600000 }); toast({ text: 'Could not send. It is kept on this phone.', tone: 'warn', ms: 600000 }) }, 400)
