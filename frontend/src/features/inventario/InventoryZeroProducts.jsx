import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Search, Trash2 } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { inventoryError, inventoryField, inventoryProductMatchRank, normalizeSearchText, quantity } from './inventoryUtils'
import useInventoryPrivacy from './useInventoryPrivacy'
import '@/styles/inventory-review.css'

const VISIBLE_PRODUCTS = 30

export default function InventoryZeroProducts({ inventoryId, onAction }) {
  const [search, setSearch] = useState('')
  const [visible, setVisible] = useState(VISIBLE_PRODUCTS)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const { hidden: hideAmounts } = useInventoryPrivacy()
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
  const closed = zeros.data?.inventario?.estado === 'cerrado'
  const query = normalizeSearchText(search)
  const matches = products
    .map((product, index) => {
      const rank = query ? inventoryProductMatchRank(product, search) : 0
      return Number.isFinite(rank) ? { product, rank, index } : null
    })
    .filter(Boolean)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ product }) => product)

  function requestRecount(product, event) {
    const trigger = event.currentTarget
    onAction?.({
      title: 'Pedir otro conteo',
      description: `El empleado volverá a contar «${product.descripcion}». Al validarlo de nuevo entrará en el siguiente lote nuevo.`,
      url: `/api/inventario/partidas/${product.id}/reconteo`,
      payload: { version: product.version },
      submitLabel: 'Pedir otro conteo',
      returnFocus: (closeEvent) => {
        closeEvent.preventDefault()
        const target = trigger.isConnected ? trigger : titleRef.current
        target?.focus()
      },
    })
  }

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
        {matches.slice(0, visible).map((product) => {
          const isMatch = hideAmounts && Number(product.existencia) === 0
          const isDiff = hideAmounts && Number(product.existencia) !== 0
          return <li key={product.id} className={`inventory-review-product${isMatch ? ' is-match' : isDiff ? ' is-different' : ''}`}>
          <div className="inventory-review-product-name">
            <h3>{product.descripcion}</h3>
            <p>{product.codigo_barras || product.clave_sicar}</p>
            <span className={`inventory-review-badge${product.completo ? ' is-confirmed' : ''}`}>{product.completo ? 'Completado' : 'Pendiente de completar'}</span>
          </div>
          <dl className="inventory-review-quantities">
            <div><dt>Conteo físico</dt><dd>{quantity(product.cantidad)}</dd></div>
            <div><dt>Existencia actual</dt><dd className={isMatch ? 'text-success' : isDiff ? 'text-destructive' : undefined}>{hideAmounts ? (isMatch ? 'Cuadra' : '•••') : quantity(product.existencia)}</dd></div>
          </dl>
          <div className="inventory-review-product-actions">
            {!closed && onAction && product.version != null && <Button type="button" variant="outline" className="inventory-review-row-action" disabled={remove.isPending} aria-label={`Pedir otro conteo de ${product.descripcion}`} onClick={(event) => requestRecount(product, event)}><RotateCcw aria-hidden="true" className="h-4 w-4" />Pedir otro conteo</Button>}
            {product.puede_eliminar && <Button type="button" variant="outline" className="inventory-review-row-action inventory-delete-product" disabled={remove.isPending} aria-label={`Eliminar ${product.descripcion}`} onClick={(event) => { triggerRef.current = event.currentTarget; setMessage(''); remove.reset(); setSelected(product) }}><Trash2 aria-hidden="true" className="h-4 w-4" />Eliminar producto</Button>}
          </div>
          {!product.puede_eliminar && product.motivo && <p className="inventory-review-product-note">{product.motivo}</p>}
        </li>})}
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
