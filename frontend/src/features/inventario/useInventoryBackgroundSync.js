import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { activeInventoryScopes, readInventoryJournal, readInventoryPendingAssignments, writeInventoryJournal } from './inventoryCountJournal'
import { inventoryOperationId, markInventoryAssignmentDenied } from './inventoryOffline'
import { updateInventoryProductCache } from './inventoryProductCache'

const running = new Map()
export { readInventoryPendingAssignments }

export async function syncInventoryJournals(userId, save) {
  if (running.has(String(userId))) return running.get(String(userId))
  const task = (async () => {
    const saved = []
    const errors = []
    for (const assignmentId of Object.keys(readInventoryPendingAssignments(userId))) {
      const storageKey = `${userId}:${assignmentId}`
      if (activeInventoryScopes.has(storageKey)) continue
      for (const id of readInventoryJournal(storageKey).keys()) {
        if (activeInventoryScopes.has(storageKey)) break
        const journal = readInventoryJournal(storageKey)
        const entry = journal.get(id)
        if (!entry || entry.conflict || (entry.error?.response?.status && entry.error.response.status < 500 && ![408, 429].includes(entry.error.response.status))) continue
        const amount = String(entry.cantidad).trim().replace(',', '.')
        if (!entry.submitted && (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) > 99999999.99)) continue
        const submitted = entry.submitted || { cantidad: amount, observacion: entry.observacion.trim(), version: entry.version, operacionId: inventoryOperationId(), revision: entry.revision }
        try {
          const baseline = new Map(journal)
          journal.set(id, { ...entry, submitted, error: null })
          writeInventoryJournal(storageKey, journal, baseline)
          const { revision: _revision, ...payload } = submitted
          const result = await save(entry.product, payload, assignmentId)
          if (activeInventoryScopes.has(storageKey)) { saved.push({ result, assignmentId }); continue }
          const latest = readInventoryJournal(storageKey)
          const current = latest.get(id)
          const currentBaseline = new Map(latest)
          if (current && (!current.submitted || current.submitted.operacionId === submitted.operacionId) && current.version <= result.version) {
            if (String(current.cantidad).trim().replace(',', '.') === submitted.cantidad && current.observacion.trim() === submitted.observacion) latest.delete(id)
            else latest.set(id, { ...current, version: result.version, submitted: null, error: null, queued: true })
            writeInventoryJournal(storageKey, latest, currentBaseline)
          }
          saved.push({ result, assignmentId })
        } catch (error) {
          if ([403, 404].includes(error.response?.status)) {
            try { await markInventoryAssignmentDenied(userId, assignmentId) } catch { /* Preserve the server denial and the original queued capture. */ }
          }
          if (activeInventoryScopes.has(storageKey)) { errors.push({ id, assignmentId, error }); break }
          const latest = readInventoryJournal(storageKey)
          const current = latest.get(id)
          if (current?.submitted?.operacionId === submitted.operacionId) {
            const baseline = new Map(latest)
            latest.set(id, { ...current, error, queued: !error.response || error.response.status >= 500, conflict: error.response?.status === 409 })
            writeInventoryJournal(storageKey, latest, baseline)
          }
          errors.push({ id, assignmentId, error })
          if (!error.response || error.response.status >= 500 || [401, 403].includes(error.response.status)) break
        }
      }
    }
    return { saved, errors }
  })()
  running.set(String(userId), task)
  try { return await task } finally { running.delete(String(userId)) }
}

export default function useInventoryBackgroundSync(userId) {
  const client = useQueryClient()
  const [pendingAssignments, setPendingAssignments] = useState({})
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState(null)
  const mounted = useRef(true)
  const refresh = useCallback(() => {
    try { if (mounted.current) setPendingAssignments(readInventoryPendingAssignments(userId)) }
    catch (failure) { if (mounted.current) setError(failure) }
  }, [userId])
  const sync = useCallback(async () => {
    if (navigator.onLine === false) { refresh(); return }
    if (mounted.current) setSyncing(true)
    try {
      const result = await syncInventoryJournals(userId, async (product, payload, assignmentId) => {
        if (String(readSession()?.user.id) !== String(userId)) throw { response: { status: 401, data: { error: 'Inicia sesión en tu cuenta para sincronizar los conteos.' } } }
        const confirmed = (await api.put(`/api/inventario/partidas/${product.id}`, payload, { timeout: 15_000 })).data.data
        await updateInventoryProductCache(userId, assignmentId, confirmed)
        return confirmed
      })
      if (result.saved.length) await client.invalidateQueries({ queryKey: ['inventario'] })
      if (mounted.current) setError(result.errors[0]?.error || null)
    } catch (failure) { if (mounted.current) setError(failure) }
    finally { if (mounted.current) setSyncing(false); refresh() }
  }, [userId, client, refresh])
  useEffect(() => {
    mounted.current = true
    refresh(); sync()
    window.addEventListener('online', sync)
    window.addEventListener('storage', refresh)
    window.addEventListener('inventario:journal', refresh)
    const timer = setInterval(sync, 15_000)
    return () => { mounted.current = false; clearInterval(timer); window.removeEventListener('online', sync); window.removeEventListener('storage', refresh); window.removeEventListener('inventario:journal', refresh) }
  }, [refresh, sync])
  return { pendingAssignments, pendingCount: Object.values(pendingAssignments).reduce((sum, count) => sum + count, 0), syncing, error, sync }
}
