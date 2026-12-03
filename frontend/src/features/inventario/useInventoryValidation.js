import { useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'

export default function useInventoryValidation() {
  const client = useQueryClient()
  function refresh() {
    return client.invalidateQueries({ queryKey: ['inventario'] })
  }
  return useMutation({
    mutationFn: async ({ id, version }) => (await api.post(`/api/inventario/partidas/${id}/validar`, { version }, { timeout: 15_000 })).data.data,
    networkMode: 'always',
    onSuccess: refresh,
    onError: (error) => {
      if (error.response?.status === 409) return refresh()
    },
  })
}
