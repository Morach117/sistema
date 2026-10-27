import { useEffect, useRef, useState } from 'react'

const DELAY = 600
function validAmount(value) { return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 99999999.99 }
function normalizedAmount(value) { return String(value).trim().replace(',', '.') }
function validationError() { return { response: { data: { error: 'Escribe una cantidad de cero o más, con hasta dos decimales.' } } } }

export function clearLegacyInventoryDrafts() {
  for (const storageName of ['sessionStorage', 'localStorage']) {
    try {
      const storage = window[storageName]
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      for (const key of keys) if (key?.startsWith('inventario-borrador:')) storage.removeItem(key)
    } catch { /* An unavailable storage has no readable legacy inventory data. */ }
  }
}

export default function useInventoryAutosave({ save, onConflict }) {
  const changes = useRef(new Map())
  const timers = useRef(new Map())
  const callbacks = useRef({ save, onConflict })
  callbacks.current = { save, onConflict }
  const mounted = useRef(true)
  const flushRef = useRef()
  const [entries, setEntries] = useState({})
  const [navigationBlocked, setNavigationBlocked] = useState(false)
  const publish = () => { if (mounted.current) setEntries(Object.fromEntries(changes.current)) }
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
      error: previous?.conflict ? previous.error : null,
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
    if (!validAmount(amount)) { changes.current.set(id, { ...entry, error: validationError() }); publish(); return }
    const submitted = { ...entry, cantidad: amount, observacion: entry.observacion.trim() }
    changes.current.set(id, { ...entry, saving: true, error: null }); publish()
    try {
      const result = await callbacks.current.save(submitted.product, { cantidad: submitted.cantidad, observacion: submitted.observacion, version: submitted.version })
      const latest = changes.current.get(id)
      if (!latest) return
      if (latest.revision === submitted.revision || (normalizedAmount(latest.cantidad) === submitted.cantidad && latest.observacion.trim() === submitted.observacion)) {
        clearTimer(id); changes.current.delete(id)
      } else {
        changes.current.set(id, { ...latest, version: result.version, saving: false, error: null })
        if (mounted.current) schedule(id, Math.max(0, latest.due - Date.now()))
      }
      publish()
    } catch (error) {
      clearTimer(id)
      const latest = changes.current.get(id)
      if (latest) changes.current.set(id, { ...latest, saving: false, error, conflict: error.response?.status === 409 })
      publish()
      if (error.response?.status === 409) callbacks.current.onConflict?.()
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
    changes.current.set(product.id, { ...entry, product, version: product.version, conflict: false, error: null })
    publish(); flush(product.id)
  }
  const pending = Object.keys(entries).length > 0
  useEffect(() => {
    mounted.current = true
    const activeTimers = timers.current
    return () => { mounted.current = false; for (const timer of activeTimers.values()) clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (!pending) { setNavigationBlocked(false); return undefined }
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
  }, [pending])
  return { entries, pending, navigationBlocked, update, flush, discard, rebase }
}
