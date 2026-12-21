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
    onSuccess: (result) => {
      if (result?.id != null) {
        const patch = {
          validado: true,
          ...(result.verificado_en ? { verificado_en: result.verificado_en } : {}),
          ...(result.verificado_por ? { verificado_por: result.verificado_por } : {}),
        }
        client.setQueriesData({ queryKey: ['inventario', 'revision'] }, (data) => {
          if (!data?.usuarios) return data
          return {
            ...data,
            usuarios: data.usuarios.map((person) => ({
              ...person,
              productos: person.productos.map((product) => Number(product.id) === Number(result.id) ? { ...product, ...patch } : product),
            })),
          }
        })
        client.setQueriesData({ queryKey: ['inventario', 'productos'] }, (data) => {
          if (!data?.productos) return data
          return {
            ...data,
            productos: data.productos.map((product) => Number(product.id) === Number(result.id) ? { ...product, ...patch } : product),
          }
        })
      }
      return refresh()
    },
    onError: (error) => {
      if (error.response?.status === 409) return refresh()
    },
  })
}
