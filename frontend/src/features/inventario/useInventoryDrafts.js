import { useEffect, useState } from 'react'

export default function useInventoryDrafts(assignmentId, userId) {
  const key = `inventario-borrador:${userId}:${assignmentId}`
  const [drafts, setDrafts] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || '{}')
      if (!saved || Array.isArray(saved) || typeof saved !== 'object') return {}
      return Object.fromEntries(Object.entries(saved).filter(([id, draft]) => /^\d+$/.test(id) && typeof draft?.cantidad === 'string' && typeof draft?.observacion === 'string' && Number.isSafeInteger(Number(draft?.version))))
    } catch { return {} }
  })
  const [storageError, setStorageError] = useState(false)
  useEffect(() => {
    try {
      if (Object.keys(drafts).length) sessionStorage.setItem(key, JSON.stringify(drafts))
      else sessionStorage.removeItem(key)
      setStorageError(false)
    } catch { setStorageError(true) }
  }, [drafts, key])
  useEffect(() => {
    if (!Object.keys(drafts).length) return undefined
    const warn = (event) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [drafts])
  function setDraft(id, value) { setDrafts((current) => ({ ...current, [id]: value })) }
  function clearDraft(id) { setDrafts((current) => { const next = { ...current }; delete next[id]; return next }) }
  return { drafts, setDraft, clearDraft, storageError }
}
