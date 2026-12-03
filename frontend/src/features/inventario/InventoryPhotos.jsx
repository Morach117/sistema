import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, ChevronLeft, ChevronRight, Download, ImageOff, Search } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField } from './inventoryUtils'

function ProductImage({ product }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    let alive = true
    let objectUrl
    api.get(`/api/inventario/fotografias/${product.foto.id}/archivo`, { responseType: 'blob' }).then((response) => {
      if (!alive) return
      objectUrl = URL.createObjectURL(response.data)
      setUrl(objectUrl)
    }).catch(() => { if (alive) setError(true) })
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [product.foto.id])
  return <article className="workspace-panel inventory-gallery-product">
    <div className="inventory-gallery-image">{url ? <img src={url} alt={product.descripcion} loading="lazy" /> : error ? <span><ImageOff aria-hidden="true" />No se pudo cargar</span> : <span role="status">Cargando imagen…</span>}</div>
    <div className="inventory-gallery-details"><h3>{product.descripcion}</h3><p className="inventory-product-code">{product.codigo_barras || product.clave_sicar}</p><p>Fotografía de {product.empleado}</p>{url && <a className="inventory-photo-download" href={url} download={`producto-${String(product.clave_sicar).replace(/[^a-zA-Z0-9_-]/g, '_')}.${product.foto.mime === 'image/png' ? 'png' : product.foto.mime === 'image/webp' ? 'webp' : 'jpg'}`}><Download aria-hidden="true" className="h-4 w-4" />Descargar imagen</a>}</div>
  </article>
}

export default function InventoryPhotos() {
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [permissionDrafts, setPermissionDrafts] = useState({})
  const client = useQueryClient()
  const permissions = useQuery({ queryKey: ['inventario', 'permisos-fotografias'], queryFn: async () => (await api.get('/api/inventario/permisos-fotografias')).data.data, retry: false })
  const photos = useQuery({ queryKey: ['inventario', 'fotografias', search, offset], queryFn: async ({ signal }) => (await api.get('/api/inventario/fotografias', { signal, params: { search, offset, limit: 12 } })).data.data, retry: false })
  const update = useMutation({
    mutationFn: async ({ id, permitido }) => api.put(`/api/inventario/permisos-fotografias/${id}`, { permitido }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['inventario'] }),
    onSettled: (_data, _error, variables) => setPermissionDrafts((current) => { const next = { ...current }; delete next[variables.id]; return next }),
  })
  return <section className="grid gap-5">
    <div className="workspace-panel inventory-photo-permissions"><div><h2>¿Quién puede tomar fotografías?</h2><p>Activa el permiso sólo para las personas que prepararán las imágenes de tus productos.</p></div>
      {permissions.isLoading && <p role="status">Cargando permisos…</p>}
      {permissions.error && <div role="alert"><p>{inventoryError(permissions.error)}</p><Button variant="outline" onClick={() => permissions.refetch()}>Reintentar permisos</Button></div>}
      {permissions.data?.length === 0 && <p className="text-sm text-muted-foreground">Primero habilita Inventario físico a tus empleados en Gestión Usuarios.</p>}
      <div className="inventory-permission-list">{(permissions.data || []).map((person) => <label key={person.id}><div><strong>{person.nombre}</strong><span>{person.usuario}</span></div><input type="checkbox" aria-label={`Permitir fotografías a ${person.nombre}`} checked={permissionDrafts[person.id] ?? !!person.puede_subir_fotos} disabled={update.isPending} onChange={(event) => { const permitido = event.target.checked; setPermissionDrafts((current) => ({ ...current, [person.id]: permitido })); update.mutate({ id: person.id, permitido }) }} /></label>)}</div>
      {update.error && <p role="alert" className="text-sm text-destructive">{inventoryError(update.error)}</p>}
    </div>
    <div className="inventory-panel-heading"><div><h2>Fotografías de productos</h2><p>Imágenes ligadas al producto para preparar tu catálogo en línea.</p></div><span className="inventory-status">{photos.data?.total || 0} productos con foto</span></div>
    <label className="inventory-gallery-search"><Search aria-hidden="true" className="h-5 w-5" /><input className={inventoryField} type="search" aria-label="Buscar fotografías" placeholder="Buscar producto o código…" value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0) }} /></label>
    {photos.isLoading && <p role="status" className="inventory-empty">Cargando fotografías…</p>}
    {photos.error && <div role="alert" className="inventory-empty"><p>{inventoryError(photos.error)}</p><Button variant="outline" onClick={() => photos.refetch()}>Reintentar fotografías</Button></div>}
    {photos.data && !photos.data.productos?.length && <div className="inventory-empty"><Camera aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><h3 className="font-semibold">{search ? 'No hay fotografías para esta búsqueda' : 'Las primeras fotografías aparecerán aquí'}</h3><p className="mt-2 text-sm text-muted-foreground">Las personas con permiso pueden tomarlas desde cada producto en su conteo.</p></div>}
    <div className="inventory-gallery">{(photos.data?.productos || []).map((product) => <ProductImage key={product.id} product={product} />)}</div>
    {Number(photos.data?.total) > 12 && <div className="flex flex-wrap items-center justify-between gap-3"><Button variant="outline" disabled={!offset || photos.isFetching} onClick={() => setOffset((value) => Math.max(0, value - 12))}><ChevronLeft aria-hidden="true" className="h-4 w-4" />Anterior</Button><span className="text-sm">{offset + 1}–{Math.min(offset + 12, photos.data.total)} de {photos.data.total}</span><Button variant="outline" disabled={offset + 12 >= photos.data.total || photos.isFetching} onClick={() => setOffset((value) => value + 12)}>Siguiente<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button></div>}
  </section>
}
