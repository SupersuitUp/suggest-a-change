// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Adapters } from '../../src/client/adapters.ts'
import { openStore } from '../../src/client/idb.ts'
import { MySuggestions } from '../../src/client/mine.tsx'
import { clearToasts } from '../../src/client/toast.tsx'
import { libraryParts } from '../../src/library/index.tsx'

afterEach(() => { cleanup(); clearToasts() })

const SRC = join(__dirname, '..', '..', 'src')

describe('an app on the component library', () => {
  it('draws the empty My suggestions with the library\'s EmptyState, with the one way on', async () => {
    const adapters: Adapters = {
      identity: async () => ({ account: 'sam', role: 'member' }),
      store: { async submit() { return 'done' }, async uploadPart() { return 'done' }, async mine() { return [] }, async one(id) { return { id } }, async append() { return 'done' } },
      words: { app: 'library-empty', owner: 'Alex' },
      phone: { store: await openStore('library-empty') },
      parts: libraryParts,
    }
    render(<MySuggestions adapters={adapters} />)
    const empty = (await screen.findByText('Nothing sent yet')).closest('.ss-empty') as HTMLElement
    expect(empty).toBeTruthy()
    expect(document.querySelector('.sac-empty')).toBeNull()
    // The shell gives a page with this mark the whole window, and the library's empty state stands in its middle.
    expect(empty.parentElement?.hasAttribute('data-empty-page')).toBe(true)
    expect(within(empty).getByText('You have not sent a suggestion yet.')).toBeTruthy()
    expect(within(empty).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(within(empty).getByRole('button', { name: 'Suggest a change' }))
    expect(await screen.findByRole('dialog', { name: 'Suggest a change' })).toBeTruthy()
  })

  it('the client entry never imports the library, so a host with its own tokens and no library keeps working', () => {
    for (const f of readdirSync(join(SRC, 'client')).filter((n) => /\.tsx?$/.test(n))) {
      expect(readFileSync(join(SRC, 'client', f), 'utf8'), f).not.toMatch(/(?:from|import)\s+['"]@supersuit\/components/)
    }
  })

  it('library.css sets every colour token from a role of the library, and types no colour', () => {
    const css = readFileSync(join(SRC, 'library', 'library.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/)
    for (const t of ['--sac-fg', '--sac-bg', '--sac-surface', '--sac-muted', '--sac-border', '--sac-accent', '--sac-accent-fg', '--sac-danger', '--sac-backdrop', '--sac-focus']) {
      expect(css, t).toMatch(new RegExp(`${t}: var\\(--[a-z-]+`))
    }
  })

  it('the stylesheet draws nothing a person must read under 13 px, and joins nothing with middle dots', () => {
    const css = readFileSync(join(SRC, 'client', 'styles.css'), 'utf8')
    const sizes = [...css.matchAll(/font-size:\s*([\d.]+)(rem|px)/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1))
    expect(sizes.length).toBeGreaterThan(10)
    expect(sizes.filter((s) => s < 13)).toEqual([])
    expect(css).not.toMatch(/\\00b7|·/)
  })
})
