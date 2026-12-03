import { useCallback, useEffect, useRef, useState } from 'react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { deleteInventoryPhoto, listInventoryPhotos, queueInventoryPhoto, syncInventoryPhotos } from './inventoryOffline'
import { updateInventoryProductCache } from './inventoryProductCache'

export default function useInventoryPhotos({ userId, assignmentId, onUploaded }) {
  const [jobs, setJobs] = useState([])
  const [error, setError] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [storing, setStoring] = useState(false)
  const active = useRef(true)
  const sending = useRef(false)
  const callback = useRef(onUploaded)
  callback.current = onUploaded
  const refresh = useCallback(async () => {
    const pending = await listInventoryPhotos(userId, assignmentId)
    if (active.current) setJobs(pending)
    return pending
  }, [userId, assignmentId])
  const sync = useCallback(async () => {
    if (sending.current || navigator.onLine === false) return
    sending.current = true; setSyncing(true)
    try {
      const result = await syncInventoryPhotos(userId, assignmentId, async (job) => {
        if (Number(readSession()?.user.id) !== Number(userId)) throw { response: { status: 403, data: { error: 'La sesión cambió. Vuelve a entrar con tu usuario para enviar estas fotografías.' } } }
        const form = new FormData()
        form.append('fotografia', job.file, job.file.name || 'producto.jpg')
        form.append('operacionId', job.operacionId)
        const result = (await api.post(`/api/inventario/partidas/${job.productId}/fotografia`, form, { timeout: 30_000 })).data.data
        await updateInventoryProductCache(userId, assignmentId, result)
        return result
      })
      for (const uploaded of result.uploaded) callback.current?.(uploaded.result)
      if (active.current) { setJobs(result.pending); setError(result.error || null) }
    } catch (failure) { if (active.current) setError(failure) }
    finally { sending.current = false; if (active.current) setSyncing(false) }
  }, [userId, assignmentId])
  useEffect(() => {
    active.current = true
    // Browsers without IndexedDB can still count; explain storage failure only when a photo is selected.
    refresh().then(sync).catch(() => {})
    const retry = () => sync()
    window.addEventListener('online', retry)
    const timer = setInterval(retry, 30_000)
    return () => { active.current = false; window.removeEventListener('online', retry); clearInterval(timer) }
  }, [refresh, sync])
  async function queue(product, file) {
    setStoring(true)
    try {
      const previous = await listInventoryPhotos(userId, assignmentId)
      await queueInventoryPhoto(userId, assignmentId, product, file)
      for (const job of previous) if (Number(job.productId) === Number(product.id)) await deleteInventoryPhoto(job.id)
      await refresh()
    }
    finally { if (active.current) setStoring(false) }
    await sync()
  }
  async function remove(id) {
    if (sending.current) return
    try { await deleteInventoryPhoto(id); await refresh() }
    catch (failure) { setError(failure) }
  }
  return { jobs, error, syncing, storing, queue, sync, remove }
}
