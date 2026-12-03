import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activeInventoryScopes, readInventoryJournal, readInventoryPendingAssignments, writeInventoryJournal } from './inventoryCountJournal'
import { syncInventoryJournals } from './useInventoryBackgroundSync'
import useInventoryAutosave from './useInventoryAutosave'

beforeEach(() => { localStorage.clear(); activeInventoryScopes.clear() })
afterEach(() => cleanup())
const draft = { product: { id: 3 }, cantidad: '4', observacion: '', version: 0, revision: 1 }
function seed(scope = '7:2') { writeInventoryJournal(scope, new Map([[3, draft]]), new Map()) }

it('synchronizes inactive letters after returning to the inventory home', async () => {
  seed()
  const save = vi.fn(async () => ({ id: 3, cantidad: 4, version: 1 }))
  const result = await syncInventoryJournals(7, save)
  expect(result.saved).toHaveLength(1)
  expect(save.mock.calls[0][1]).toMatchObject({ cantidad: '4', version: 0 })
  expect(readInventoryPendingAssignments(7)).toEqual({})
})

it('does not send another employee drafts or race the active count screen', async () => {
  seed('8:2'); seed('7:3')
  activeInventoryScopes.add('7:3')
  const save = vi.fn()
  await syncInventoryJournals(7, save)
  expect(save).not.toHaveBeenCalled()
  expect(readInventoryPendingAssignments(7)).toEqual({ 3: 1 })
})

it('replays the same operation after a lost response and leaves conflicts for human review', async () => {
  seed()
  const save = vi.fn().mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce({ response: { status: 409, data: { error: 'Cambió desde otra pantalla.' } } })
  await syncInventoryJournals(7, save)
  await syncInventoryJournals(7, save)
  await syncInventoryJournals(7, save)
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[0][1]).toEqual(save.mock.calls[1][1])
  expect(readInventoryJournal('7:2').get(3).conflict).toBe(true)
})

it('preserves newer typing made while an inactive-letter save is in flight', async () => {
  seed()
  let finish
  const request = syncInventoryJournals(7, async () => new Promise((resolve) => { finish = resolve }))
  const journal = readInventoryJournal('7:2')
  const baseline = new Map(journal)
  journal.set(3, { ...journal.get(3), cantidad: '45', revision: 2 })
  writeInventoryJournal('7:2', journal, baseline)
  finish({ id: 3, cantidad: 4, version: 1 })
  await request
  expect(readInventoryJournal('7:2').get(3)).toMatchObject({ cantidad: '45', version: 1, submitted: null })
})

it('hands in-flight settlement to a newly opened count screen without changing its journal baseline', async () => {
  seed()
  let finish
  const request = syncInventoryJournals(7, async () => new Promise((resolve) => { finish = resolve }))
  const save = vi.fn(async (_product, input) => ({ id: 3, cantidad: Number(input.cantidad), version: input.cantidad === '4' ? 1 : 2 }))
  const active = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save }))
  act(() => active.result.current.update(draft.product, { cantidad: '45' }))
  await act(async () => { finish({ id: 3, cantidad: 4, version: 1 }); await request })
  expect(readInventoryJournal('7:2').get(3)).toMatchObject({ cantidad: '45', version: 0 })
  await act(async () => active.result.current.flush(3))
  await waitFor(() => expect(active.result.current.pending).toBe(false), { timeout: 2000 })
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[1][1]).toMatchObject({ cantidad: '45', version: 1 })
  expect(readInventoryJournal('7:2').size).toBe(0)
})
