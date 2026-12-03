import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, Trash2 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { inventoryError, inventoryField, quantity } from './inventoryUtils'
import '@/styles/inventory-review.css'

const VISIBLE_PRODUCTS = 30

export default function InventoryZeroProducts({ inventoryId }) {
  const [search, setSearch] = useState('')
  const [visible, setVisible] = useState(VISIBLE_PRODUCTS)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const client = useQueryClient()
  const titleRef = useRef(null)
  const triggerRef = useRef(null)
  const actionPending = useRef(false)
  const listKey = ['inventario', 'productos-en-cero', inventoryId]
  const url = `/api/inventario/${inventoryId}/productos-en-cero`
  const zeros = useQuery({
    queryKey: listKey,
    queryFn: async ({ signal }) => (await api.get(url, { signal })).data.data,
    retry: false,
  })
  const remove = useMutation({
    mutationFn: async (product) => api.delete(`${url}/${product.id}`),
    onSuccess: async (_result, product) => {
      await client.cancelQueries({ queryKey: listKey })
      client.setQueryData(listKey, (data) => data && { ...data, productos: data.productos.filter((item) => item.id !== product.id) })
      setSelected(null)
      setMessage(`«${product.descripcion}» se eliminó del catálogo.`)
      await Promise.all([
        client.invalidateQueries({ queryKey: ['inventario'] }),
        client.invalidateQueries({ queryKey: ['catalogo'] }),
      ])
    },
    onSettled: () => { actionPending.current = false },
  })
  const products = zeros.data?.productos || []
  const query = search.trim().toLocaleLowerCase('es-MX')
  const matches = products.filter((product) => [product.descripcion, product.clave_sicar, product.codigo_barras].some((value) => String(value ?? '').toLocaleLowerCase('es-MX').includes(query)))

  return (
    <section aria-labelledby="inventory-zero-title" className="inventory-review-layout">
      <div className="inventory-review-header">
        <div><h2 id="inventory-zero-title" ref={titleRef} tabIndex={-1}>Revisar y eliminar productos</h2><p>Para eliminar un producto, completa su revisión y verifica que su existencia actual sea cero.</p></div>
        {zeros.data && <span className="inventory-status">{products.length} {products.length === 1 ? 'producto' : 'productos'}</span>}
      </div>
      {message && <p className="inventory-review-confirmed" role="status">{message}</p>}
      {products.length > 0 && <label className="inventory-review-search"><span>Buscar producto o código</span><span className="inventory-review-search-field"><Search aria-hidden="true" className="h-4 w-4" /><input type="search" className={inventoryField} value={search} onChange={(event) => { setSearch(event.target.value); setVisible(VISIBLE_PRODUCTS) }} /></span></label>}
      {zeros.isLoading && <p role="status" className="inventory-empty">Cargando productos en cero…</p>}
      {zeros.error && <div role="alert" className="inventory-empty"><p>{inventoryError(zeros.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => zeros.refetch()}>Reintentar</Button></div>}
      {zeros.data && !matches.length && <p className="inventory-empty">{query && products.length ? 'No encontramos productos con esa búsqueda.' : 'En esta jornada todavía no hay productos con conteo en cero.'}</p>}
      <ul className="inventory-review-products">
        {matches.slice(0, visible).map((product) => <li key={product.id} className="inventory-review-product">
          <div className="inventory-review-product-name">
            <h3>{product.descripcion}</h3>
            <p>{product.codigo_barras || product.clave_sicar}</p>
            <span className={`inventory-review-badge${product.completo ? ' is-confirmed' : ''}`}>{product.completo ? 'Completado' : 'Pendiente de completar'}</span>
          </div>
          <dl className="inventory-review-quantities">
            <div><dt>Conteo físico</dt><dd>{quantity(product.cantidad)}</dd></div>
            <div><dt>Existencia actual</dt><dd>{quantity(product.existencia)}</dd></div>
          </dl>
          {product.puede_eliminar ? <Button type="button" variant="outline" className="inventory-review-row-action inventory-delete-product" disabled={remove.isPending} aria-label={`Eliminar ${product.descripcion}`} onClick={(event) => { triggerRef.current = event.currentTarget; setMessage(''); remove.reset(); setSelected(product) }}><Trash2 aria-hidden="true" className="h-4 w-4" />Eliminar producto</Button> : product.motivo && <p className="inventory-review-product-note">{product.motivo}</p>}
        </li>)}
      </ul>
      {visible < matches.length && <Button type="button" variant="outline" className="inventory-review-more" onClick={() => setVisible((count) => count + VISIBLE_PRODUCTS)}>Ver más productos ({matches.length - visible})</Button>}
      {selected && <Dialog open onOpenChange={(open) => { if (!open && !actionPending.current) setSelected(null) }}>
        <DialogContent showCloseButton={false} className="bg-card p-5 sm:p-6" onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = triggerRef.current?.isConnected && !triggerRef.current.disabled ? triggerRef.current : titleRef.current
          target?.focus()
        }}>
          <DialogHeader><DialogTitle>Eliminar producto del catálogo</DialogTitle><DialogDescription>Se eliminará «{selected.descripcion}» del catálogo. Se conservará su historial de inventario.</DialogDescription></DialogHeader>
          {remove.error && <p role="alert" className="text-sm text-destructive">{inventoryError(remove.error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={remove.isPending} onClick={() => setSelected(null)}>Cancelar</Button>
            <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => { if (actionPending.current) return; actionPending.current = true; remove.mutate(selected) }}>{remove.isPending ? 'Eliminando…' : 'Confirmar eliminación'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </section>
  )
}
