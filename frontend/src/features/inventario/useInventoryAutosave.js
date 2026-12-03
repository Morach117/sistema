import { useEffect, useRef, useState } from 'react'
import { inventoryOperationId } from './inventoryOffline'
import { activeInventoryScopes, readInventoryJournal, writeInventoryJournal } from './inventoryCountJournal'

const DELAY = 600
function validAmount(value) { return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 99999999.99 }
function normalizedAmount(value) { return String(value).trim().replace(',', '.') }
function validationError() { return { response: { data: { error: 'Escribe una cantidad de cero o más, con hasta dos decimales.' } } } }
function recover(storageKey) {
  if (!storageKey) return { entries: [], error: null }
  try {
    return { entries: [...readInventoryJournal(storageKey)], error: null }
  } catch (error) { return { entries: [], error } }
}

export function clearLegacyInventoryDrafts() {
  for (const storageName of ['sessionStorage', 'localStorage']) {
    try {
      const storage = window[storageName]
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      for (const key of keys) if (key?.startsWith('inventario-borrador:')) storage.removeItem(key)
    } catch { /* An unavailable storage has no readable legacy inventory data. */ }
  }
}

export default function useInventoryAutosave({ save, onConflict, storageKey }) {
  const initial = useRef(null)
  if (!initial.current) initial.current = recover(storageKey)
  const changes = useRef(new Map(initial.current.entries))
  const baseline = useRef(new Map(initial.current.entries))
  const timers = useRef(new Map())
  const callbacks = useRef({ save, onConflict })
  callbacks.current = { save, onConflict }
  const mounted = useRef(true)
  const flushRef = useRef()
  const [entries, setEntries] = useState(() => Object.fromEntries(initial.current.entries))
  const [storageError, setStorageError] = useState(initial.current.error)
  const [offline, setOffline] = useState(() => navigator.onLine === false)
  const [navigationBlocked, setNavigationBlocked] = useState(false)
  const publish = () => {
    let error = null
    if (storageKey) {
      try {
        writeInventoryJournal(storageKey, changes.current, baseline.current)
      } catch (failure) { error = failure }
    }
    for (const [id, entry] of changes.current) changes.current.set(id, { ...entry, localSaved: !!storageKey && !error })
    if (mounted.current) { setEntries(Object.fromEntries(changes.current)); setStorageError(error) }
  }
  const clearTimer = (id) => { clearTimeout(timers.current.get(id)); timers.current.delete(id) }
  function schedule(id, wait = DELAY) {
    clearTimer(id)
    timers.current.set(id, setTimeout(() => { timers.current.delete(id); flushRef.current(id) }, wait))
  }
  function update(product, patch) {
    const previous = changes.current.get(product.id)
    const entry = {
      product, cantidad: product.cantidad === null ? '' : String(product.cantidad), observacion: product.observacion || '', version: product.version,
      ...previous, ...patch, revision: (previous?.revision || 0) + 1, due: Date.now() + DELAY,
      error: previous?.conflict ? previous.error : null, queued: false,
    }
    changes.current.set(product.id, entry); publish()
    if (!entry.conflict) schedule(product.id)
  }
  async function flush(id) {
    clearTimer(id)
    const entry = changes.current.get(id)
    if (!entry || entry.conflict) return
    if (entry.saving) { changes.current.set(id, { ...entry, due: Date.now() }); return }
    const amount = normalizedAmount(entry.cantidad)
    if (!entry.submitted && !validAmount(amount)) { changes.current.set(id, { ...entry, error: validationError() }); publish(); return }
    // Replay the exact operation after an ambiguous timeout before sending newer typing.
    const submitted = entry.submitted || { cantidad: amount, observacion: entry.observacion.trim(), version: entry.version, operacionId: inventoryOperationId(), revision: entry.revision }
    changes.current.set(id, { ...entry, submitted, saving: true, error: null, queued: false }); publish()
    try {
      const { revision: _revision, ...payload } = submitted
      const result = await callbacks.current.save(entry.product, payload)
      const latest = changes.current.get(id)
      if (!latest) return
      if (latest.revision === submitted.revision || (normalizedAmount(latest.cantidad) === submitted.cantidad && latest.observacion.trim() === submitted.observacion)) {
        clearTimer(id); changes.current.delete(id)
      } else {
        changes.current.set(id, { ...latest, version: result.version, submitted: null, saving: false, error: null })
        if (mounted.current) schedule(id, Math.max(0, latest.due - Date.now()))
      }
      publish()
    } catch (error) {
      clearTimer(id)
      const latest = changes.current.get(id)
      const transient = !error.response || error.response.status >= 500
      if (latest) changes.current.set(id, { ...latest, saving: false, error, queued: transient, conflict: error.response?.status === 409, submitted: transient ? latest.submitted : null })
      publish()
      if ([403, 404, 409].includes(error.response?.status)) callbacks.current.onConflict?.()
    }
  }
  flushRef.current = flush
  function discard(id) {
    if (changes.current.get(id)?.saving) return
    clearTimer(id); changes.current.delete(id); publish()
  }
  function rebase(product) {
    const entry = changes.current.get(product.id)
    if (!entry || entry.saving) return
    changes.current.set(product.id, { ...entry, product, version: product.version, submitted: null, conflict: false, error: null })
    publish(); return flush(product.id)
  }
  const pending = Object.keys(entries).length > 0
  const blocking = pending && Object.values(entries).some((entry) => !entry.localSaved)
  async function syncAll() {
    for (const id of changes.current.keys()) {
      if (!mounted.current) break
      await flushRef.current(id)
    }
  }
  useEffect(() => {
    mounted.current = true
    const activeTimers = timers.current
    return () => { mounted.current = false; for (const timer of activeTimers.values()) clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (!storageKey) return undefined
    activeInventoryScopes.add(storageKey)
    const online = () => { setOffline(false); syncAll() }
    const offline = () => setOffline(true)
    const retry = setInterval(() => {
      if (navigator.onLine !== false) for (const [id, entry] of changes.current) if (entry.queued) flushRef.current(id)
    }, 15_000)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    for (const [id, entry] of changes.current) if (!entry.conflict) schedule(id)
    return () => { activeInventoryScopes.delete(storageKey); clearInterval(retry); window.removeEventListener('online', online); window.removeEventListener('offline', offline) }
  }, [storageKey])
  useEffect(() => {
    if (!blocking) { setNavigationBlocked(false); return undefined }
    const currentIndex = window.history.state?.idx
    const currentState = window.history.state
    const currentUrl = window.location.href
    const warn = (event) => { event.preventDefault(); event.returnValue = '' }
    const blockLink = (event) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) { event.preventDefault(); event.stopPropagation(); setNavigationBlocked(true) }
    }
    const blockNavigation = (event) => { event.preventDefault(); setNavigationBlocked(true) }
    const blockHistory = (event) => {
      event.stopImmediatePropagation()
      const nextIndex = event.state?.idx
      if (Number.isInteger(currentIndex) && Number.isInteger(nextIndex)) {
        if (currentIndex !== nextIndex) { setNavigationBlocked(true); window.history.go(currentIndex - nextIndex) }
      } else {
        setNavigationBlocked(true)
        window.history.pushState(currentState, '', currentUrl)
      }
    }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('popstate', blockHistory, true)
    window.addEventListener('app:before-navigation', blockNavigation)
    document.addEventListener('click', blockLink, true)
    return () => { window.removeEventListener('beforeunload', warn); window.removeEventListener('popstate', blockHistory, true); window.removeEventListener('app:before-navigation', blockNavigation); document.removeEventListener('click', blockLink, true) }
  }, [blocking])
  return { entries, pending, blocking, pendingCount: Object.keys(entries).length, restored: initial.current.entries.length > 0, storageError, offline, navigationBlocked, update, flush, discard, rebase, syncAll }
}
