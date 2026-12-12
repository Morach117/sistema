import { useCallback, useEffect, useRef, useState } from 'react'
import api from '@/lib/api'
import { readSession } from '@/auth/session'
import { inventoryOperationId } from './inventoryOffline'
import { updateInventoryProductCache } from './inventoryProductCache'

export default function useInventoryPhotos({ userId, assignmentId, onUploaded }) {
  const [uploading, setUploading] = useState(false)
  const active = useRef(true)
  const sending = useRef(false)
  const callback = useRef(onUploaded)
  callback.current = onUploaded

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const upload = useCallback(async (product, file, operacionId = inventoryOperationId()) => {
    if (sending.current) {
      throw new Error('Ya se está subiendo otra fotografía. Espera un momento e intenta de nuevo.')
    }
    if (navigator.onLine === false) {
      throw new Error('Se necesita conexión con el servidor para subir la fotografía. No se guardó ninguna imagen en este dispositivo.')
    }
    if (Number(readSession()?.user.id) !== Number(userId)) {
      throw { response: { status: 403, data: { error: 'La sesión cambió. Vuelve a entrar con tu usuario para subir esta fotografía.' } } }
    }
    sending.current = true
    if (active.current) setUploading(true)
    try {
      const form = new FormData()
      form.append('fotografia', file, file.name || 'producto.jpg')
      form.append('operacionId', operacionId)
      const result = (await api.post(`/api/inventario/partidas/${product.id}/fotografia`, form, { timeout: 60_000 })).data?.data
      if (!result?.foto?.id) {
        throw new Error('El servidor no confirmó el guardado de la fotografía. Intenta de nuevo.')
      }
      await updateInventoryProductCache(userId, assignmentId, result).catch(() => {})
      callback.current?.(result)
      return result
    } finally {
      sending.current = false
      if (active.current) setUploading(false)
    }
  }, [userId, assignmentId])

  return { uploading, upload }
}
