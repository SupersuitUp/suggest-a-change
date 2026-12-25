// @vitest-environment jsdom
// The sheet is its own file: a page that only carries the entry never loads it, a quiet moment fetches it, and a fetch
// that fails says so and can be tried again.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Adapters } from '../../src/client/adapters.ts'

const sheet = vi.hoisted(() => ({ loads: 0, fail: 0 }))
const adapters = { words: { app: 'Demo', owner: 'Sam' }, identity: async () => null } as unknown as Adapters
const where = { screen: 'home', route: '/' }

beforeEach(() => {
  vi.resetModules(); sheet.loads = 0; sheet.fail = 0
  vi.doMock('../../src/client/sheet.tsx', () => {
    sheet.loads++
    if (sheet.fail-- > 0) throw new Error('offline')
    return { SuggestSheet: () => <div role="dialog" aria-label="The real sheet" /> }
  })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.doUnmock('../../src/client/sheet.tsx') })

it('a page that takes the entry, the news and the lists does not load the sheet', async () => {
  const client = await import('../../src/client/index.ts')
  expect(client.SuggestSheet).toBeTypeOf('function')
  expect(sheet.loads).toBe(0)
})

it('fetches it when the page goes quiet, so a later tap opens it at once', async () => {
  const { SuggestEntry, SuggestSheet, prepareSheet } = await import('../../src/client/index.ts')
  vi.useFakeTimers()
  render(<SuggestEntry adapters={adapters} onOpen={() => {}} />)
  expect(sheet.loads).toBe(0)
  await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
  vi.useRealTimers()
  await prepareSheet()
  expect(sheet.loads).toBe(1)
  render(<SuggestSheet adapters={adapters} where={where} />)
  expect(screen.getByRole('dialog', { name: 'The real sheet' })).toBeTruthy()
})

it('opens it on a tap that comes first', async () => {
  const { SuggestSheet } = await import('../../src/client/index.ts')
  render(<SuggestSheet adapters={adapters} where={where} />)
  expect(await screen.findByRole('dialog', { name: 'The real sheet' })).toBeTruthy()
})

it('says so when it could not be fetched, and tries again', async () => {
  sheet.fail = 1
  const { SuggestSheet } = await import('../../src/client/index.ts')
  render(<SuggestSheet adapters={adapters} where={where} onClose={() => {}} />)
  expect((await screen.findByRole('alert')).textContent).toMatch(/did not load/)
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('dialog', { name: 'The real sheet' })).toBeTruthy()
})
