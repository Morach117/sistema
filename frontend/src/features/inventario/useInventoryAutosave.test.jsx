import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import useInventoryAutosave from './useInventoryAutosave'

const product = { id: 3, descripcion: 'Cuaderno', cantidad: null, observacion: '', version: 0 }
const networkError = { message: 'Network Error' }

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('durable inventory counts', () => {
  it('recovers a count after reload only for its employee and assignment', async () => {
    const first = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save: vi.fn().mockRejectedValue(networkError) }))
    act(() => first.result.current.update(product, { cantidad: '12.5' }))
    expect(first.result.current.entries[3].localSaved).toBe(true)
    expect(first.result.current.blocking).toBe(false)
    first.unmount()
    const differentEmployee = renderHook(() => useInventoryAutosave({ storageKey: '8:2', save: vi.fn() }))
    expect(differentEmployee.result.current.pending).toBe(false)
    const restored = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save: vi.fn().mockRejectedValue(networkError) }))
    expect(restored.result.current.entries[3].cantidad).toBe('12.5')
    expect(restored.result.current.restored).toBe(true)
    expect(restored.result.current.pendingCount).toBe(1)
  })

  it('retries a lost response with the same operation id before sending newer typing', async () => {
    const sent = []
    let fail = true
    const save = vi.fn(async (_product, input) => {
      sent.push(input)
      if (fail) { fail = false; throw networkError }
      return { id: 3, cantidad: Number(input.cantidad), version: sent.length === 2 ? 1 : 2 }
    })
    const { result } = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save }))
    act(() => result.current.update(product, { cantidad: '2' }))
    await act(async () => result.current.flush(3))
    act(() => result.current.update(product, { cantidad: '23' }))
    await act(async () => result.current.flush(3))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3), { timeout: 2000 })
    expect(sent[1]).toEqual(sent[0])
    expect(sent[0].operacionId).toMatch(/^[a-f0-9-]{36}$/i)
    expect(sent[2]).toMatchObject({ cantidad: '23', version: 1 })
    expect(sent[2].operacionId).not.toBe(sent[0].operacionId)
    await waitFor(() => expect(result.current.pending).toBe(false))
  })

  it('preserves the in-flight operation on reload after the server may have committed', async () => {
    const savedPayloads = []
    const first = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save: async (_p, input) => { savedPayloads.push(input); throw networkError } }))
    act(() => first.result.current.update(product, { cantidad: '0' }))
    await act(async () => first.result.current.flush(3))
    first.unmount()
    const restored = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save: async (_p, input) => { savedPayloads.push(input); return { id: 3, cantidad: 0, version: 1 } } }))
    await act(async () => restored.result.current.flush(3))
    expect(savedPayloads[1]).toEqual(savedPayloads[0])
    expect(restored.result.current.pending).toBe(false)
  })

  it('keeps conflicts until a person explicitly rebases against the new version', async () => {
    const onConflict = vi.fn()
    const save = vi.fn().mockRejectedValueOnce({ response: { status: 409, data: { error: 'Cambió' } } }).mockResolvedValue({ id: 3, cantidad: 4, version: 9 })
    const { result } = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save, onConflict }))
    act(() => result.current.update(product, { cantidad: '4' }))
    await act(async () => result.current.flush(3))
    await act(async () => { window.dispatchEvent(new Event('online')); await result.current.syncAll() })
    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.entries[3].conflict).toBe(true)
    expect(onConflict).toHaveBeenCalledOnce()
    await act(async () => result.current.rebase({ ...product, version: 8 }))
    expect(save.mock.calls[1][1].version).toBe(8)
    expect(save.mock.calls[1][1].operacionId).not.toBe(save.mock.calls[0][1].operacionId)
  })

  it('never claims a count is durable when browser storage is full', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
    const { result } = renderHook(() => useInventoryAutosave({ storageKey: '7:2', save: vi.fn() }))
    act(() => result.current.update(product, { cantidad: '4' }))
    expect(result.current.entries[3].localSaved).toBe(false)
    expect(result.current.storageError).toBeTruthy()
    expect(result.current.blocking).toBe(true)
  })
})
