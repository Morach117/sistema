import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'

const POLL_MS = 2_500

export default function useInventoryLiveSync(inventoryId, { enabled = true, pollMs = POLL_MS } = {}) {
  const client = useQueryClient()
  const versionRef = useRef(null)

  useEffect(() => {
    if (!enabled || !inventoryId) return undefined
    let active = true
    let inFlight = false
    let controller = null
    versionRef.current = null

    async function check() {
      if (!active || inFlight) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      inFlight = true
      controller = new AbortController()
      try {
        const response = await api.get(`/api/inventario/${inventoryId}/revision/cambios`, {
          signal: controller.signal,
          timeout: 5_000,
        })
        const nextVersion = response?.data?.data?.version
        if (!active || !nextVersion) return
        if (versionRef.current === null) {
          versionRef.current = nextVersion
        } else if (versionRef.current !== nextVersion) {
          versionRef.current = nextVersion
          client.invalidateQueries({ queryKey: ['inventario', 'revision', inventoryId] })
          client.invalidateQueries({ queryKey: ['inventario', 'resumen'] })
          client.invalidateQueries({ queryKey: ['inventario', 'productos'] })
        }
      } catch {
        // Silent fallback: standard query polling continues normally.
      } finally {
        inFlight = false
      }
    }

    check()
    const timer = setInterval(check, pollMs)
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      clearInterval(timer)
      controller?.abort()
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    }
  }, [client, enabled, inventoryId, pollMs])
}
