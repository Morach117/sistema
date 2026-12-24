import { useCallback, useEffect, useState } from 'react'

const STORAGE_KEY = 'inventario-ocultar-cantidades'
const EVENT_NAME = 'inventario:privacy-change'

function readHidden() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export default function useInventoryPrivacy() {
  const [hidden, setHidden] = useState(readHidden)

  useEffect(() => {
    const sync = () => setHidden(readHidden())
    window.addEventListener(EVENT_NAME, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT_NAME, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const toggle = useCallback(() => {
    const next = !readHidden()
    try {
      if (next) localStorage.setItem(STORAGE_KEY, '1')
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Fall back to in-memory toggle when storage is unavailable.
    }
    setHidden(next)
    window.dispatchEvent(new Event(EVENT_NAME))
  }, [])

  return { hidden, toggle }
}
