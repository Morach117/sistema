import { useEffect, useId, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCheck, ChevronDown, Clock, Eye, EyeOff, Pencil, RotateCcw, Search, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { formatInventoryDateTime, inventoryError, inventoryField, inventoryProductMatchRank, inventoryStates, normalizeSearchText, quantity } from './inventoryUtils'
import InventoryBarcodeScanner from './InventoryBarcodeScanner'
import useInventoryLiveSync from './useInventoryLiveSync'
import useInventoryPrivacy from './useInventoryPrivacy'
import useInventoryValidation from './useInventoryValidation'
import '@/styles/inventory-review.css'

const VISIBLE_PRODUCTS = 30
const alphaCollator = new Intl.Collator('es-MX', { sensitivity: 'base', numeric: true })

function productLetter(product) {
  if (product.letra && String(product.letra).trim()) return String(product.letra).trim().toUpperCase()
  const trimmed = String(product.descripcion ?? '').trim()
  if (!trimmed) return '#'
  const firstChar = trimmed.charAt(0).toUpperCase()
  if (firstChar === 'Ñ') return 'Ñ'
  const base = firstChar.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return /^[A-Z]$/.test(base) ? base : '#'
}

function compareLetters(left, right) {
  if (left === right) return 0
  if (left === '#') return 1
  if (right === '#') return -1
  return alphaCollator.compare(left, right)
}

function compareProductsAlpha(left, right) {
  return alphaCollator.compare(left.descripcion || '', right.descripcion || '') || Number(left.id) - Number(right.id)
}

function reviewProductPriority(product, personId) {
  const recount = Boolean(product.reconteo_pendiente)
  const current = product.cantidad_actual != null && product.contado_por === personId
  const validated = current && (product.validado || product.cero_completado)
  if (current && !recount && !validated) return 0
  if (recount) return 1
  return 2
}

function ReviewProduct({ product, personId, closed, hideAmounts, onAction }) {
  const heading = useRef(null)
  const editInput = useRef(null)
  const validating = useRef(false)
  const validationId = useId()
  const client = useQueryClient()
  const validation = useInventoryValidation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [editError, setEditError] = useState(null)
  const recount = Boolean(product.reconteo_pendiente)
  const current = product.cantidad_actual != null && product.contado_por === personId
  const difference = !hideAmounts && current && product.diferencia != null && Number(product.diferencia) !== 0
  const verified = !recount && Boolean(product.validado || product.cero_completado)
  const validated = current && verified
  const canAct = current && !recount && !closed && product.asignacion_id
  const canValidate = canAct && !validated
  const canEdit = !closed && Boolean(product.asignacion_id) && product.version != null
  const canRecount = !closed && !recount && Boolean(product.asignacion_id) && product.version != null && product.cantidad_actual != null
  const history = product.conteos || []
  const showFirstCount = product.cantidad_inicial != null && (recount || history.length > 1 || product.cantidad_inicial !== product.cantidad_actual)
  const status = recount ? 'Por volver a contar' : difference ? 'Con diferencia' : null
  const countedAt = formatInventoryDateTime(product.contado_en || history[history.length - 1]?.contado_en)
  const verifiedAt = formatInventoryDateTime(product.verificado_en)
  const displayAmount = (value) => (hideAmounts ? '•••' : quantity(value))

  const saveQuantity = useMutation({
    mutationFn: async ({ cantidad, version }) => (await api.put(`/api/inventario/partidas/${product.id}`, {
      cantidad,
      observacion: product.observacion ?? '',
      version,
    }, { timeout: 15_000 })).data.data,
    networkMode: 'always',
    onSuccess: () => {
      setEditing(false)
      setEditError(null)
      client.invalidateQueries({ queryKey: ['inventario'] })
      heading.current?.focus({ preventScroll: true })
    },
    onError: (error) => {
      setEditError(inventoryError(error))
      if (error.response?.status === 409) client.invalidateQueries({ queryKey: ['inventario'] })
    },
  })

  useEffect(() => {
    if (editing) {
      editInput.current?.focus()
      editInput.current?.select?.()
    }
  }, [editing])

  useEffect(() => {
    if (closed && editing) { setEditing(false); setEditError(null) }
  }, [closed, editing])

  function startEdit() {
    setDraft(hideAmounts || product.cantidad_actual == null ? '' : String(product.cantidad_actual))
    setEditError(null)
    setEditing(true)
  }

  function cancelEdit() {
    if (saveQuantity.isPending) return
    setEditing(false)
    setEditError(null)
    heading.current?.focus()
  }

  function submitEdit(event) {
    event.preventDefault()
    if (saveQuantity.isPending) return
    const normalized = draft.trim().replace(',', '.')
    if (!/^\d+(\.\d{1,2})?$/.test(normalized) || Number(normalized) > 99999999.99) {
      setEditError('Ingresa una cantidad de 0 a 99999999.99, con máximo dos decimales.')
      return
    }
    setEditError(null)
    saveQuantity.mutate({ cantidad: normalized, version: product.version })
  }

  function requestRecount(event) {
    const trigger = event.currentTarget
    onAction({
      title: 'Pedir otro conteo',
      description: `El empleado volverá a contar «${product.descripcion}». El primer conteo quedará guardado.`,
      url: `/api/inventario/partidas/${product.id}/reconteo`,
      payload: { version: product.version },
      submitLabel: 'Pedir otro conteo',
      returnFocus: (closeEvent) => {
        closeEvent.preventDefault()
        const target = trigger.isConnected ? trigger : heading.current
        target?.focus()
      },
    })
  }

  function validate(event) {
    if (validating.current) return
    validating.current = true
    const trigger = event.currentTarget
    const focused = document.activeElement === trigger
    validation.mutate({ id: product.id, version: product.version }, {
      onSuccess: () => {
        if (focused && [trigger, document.body].includes(document.activeElement)) heading.current?.focus({ preventScroll: true })
      },
      onSettled: () => { validating.current = false },
    })
  }

  return (
    <li className={`inventory-review-product${recount ? ' is-recount' : difference ? ' is-different' : ''}`}>
      <div className="inventory-review-product-name">
        <h3 ref={heading} tabIndex={-1} aria-describedby={validated ? validationId : undefined}>{product.descripcion}</h3>
        <p>{product.codigo_barras || product.clave_sicar}</p>
        <div className="inventory-review-timestamps">
          <span><Clock aria-hidden="true" className="h-3.5 w-3.5" /><strong>Contado:</strong> {countedAt || 'Sin registro'}</span>
          <span><Check aria-hidden="true" className="h-3.5 w-3.5" /><strong>Verificado:</strong> {verified ? (verifiedAt || 'Sin registro de hora') : 'Pendiente'}{verified && product.verificado_por ? ` (${product.verificado_por})` : ''}</span>
        </div>
        {(status || validated) && <div className="inventory-review-badges">
          {status && <span className="inventory-review-badge">{status}</span>}
          {validated && <span id={validationId} className="inventory-review-badge is-confirmed">{product.cero_completado ? 'Cero completado' : 'Conteo validado'}</span>}
        </div>}
      </div>
      <dl className="inventory-review-quantities">
        <div><dt>Sistema</dt><dd className={hideAmounts ? 'is-masked' : undefined} aria-label={hideAmounts ? 'Cantidad oculta' : undefined}>{displayAmount(product.existencia)}</dd></div>
        <div><dt>{current ? 'Contado' : 'Contó esta persona'}</dt><dd className={hideAmounts ? 'is-masked' : undefined} aria-label={hideAmounts ? 'Cantidad oculta' : undefined}>{displayAmount(current ? product.cantidad_actual : product.cantidad)}</dd></div>
        {showFirstCount && <div><dt>Primer conteo</dt><dd className={hideAmounts ? 'is-masked' : undefined} aria-label={hideAmounts ? 'Cantidad oculta' : undefined}>{displayAmount(product.cantidad_inicial)}</dd></div>}
        {!current && product.cantidad_actual != null && <div><dt>Conteo actual</dt><dd className={hideAmounts ? 'is-masked' : undefined} aria-label={hideAmounts ? 'Cantidad oculta' : undefined}>{displayAmount(product.cantidad_actual)}</dd></div>}
      </dl>
      {!editing && (canValidate || canEdit || canRecount) && <div className="inventory-review-product-actions">
        {canValidate && <Button type="button" className="inventory-review-row-action" onClick={validate} aria-disabled={validation.isPending} disabled={saveQuantity.isPending} aria-label={`${validation.isPending ? 'Validando conteo' : 'Validar conteo'} de ${product.descripcion}`}>
          <Check aria-hidden="true" className="h-4 w-4" />{validation.isPending ? 'Validando…' : 'Validar conteo'}
        </Button>}
        {canEdit && <Button type="button" variant="outline" className="inventory-review-row-action" disabled={validation.isPending || saveQuantity.isPending} onClick={startEdit} aria-label={`Modificar cantidad de ${product.descripcion}`}>
          <Pencil aria-hidden="true" className="h-4 w-4" />Modificar cantidad
        </Button>}
        {canRecount && <Button type="button" variant="outline" className="inventory-review-row-action" disabled={validation.isPending || saveQuantity.isPending} onClick={requestRecount} aria-label={`Pedir otro conteo de ${product.descripcion}`}>
          <RotateCcw aria-hidden="true" className="h-4 w-4" />Pedir otro conteo
        </Button>}
      </div>}
      {editing && <form className="inventory-review-edit-form" onSubmit={submitEdit} onKeyDown={(event) => { if (event.key === 'Escape') cancelEdit() }}>
        <label className="inventory-review-edit-field">
          <span>Nueva cantidad <span className="sr-only">de {product.descripcion}</span></span>
          <input ref={editInput} type="text" inputMode="decimal" autoComplete="off" maxLength={12} placeholder="0" className={inventoryField} value={draft} onChange={(event) => { setDraft(event.target.value); setEditError(null) }} disabled={saveQuantity.isPending} />
        </label>
        <div className="inventory-review-edit-actions">
          <Button type="submit" className="inventory-review-row-action" disabled={saveQuantity.isPending}>
            <Check aria-hidden="true" className="h-4 w-4" />{saveQuantity.isPending ? 'Guardando…' : 'Guardar cantidad'}
          </Button>
          <Button type="button" variant="outline" className="inventory-review-row-action" disabled={saveQuantity.isPending} onClick={cancelEdit}>
            <X aria-hidden="true" className="h-4 w-4" />Cancelar
          </Button>
        </div>
        {editError && <p role="alert" className="inventory-review-product-note text-destructive">{editError}</p>}
      </form>}
      {validation.error && <p role="alert" className="inventory-review-product-note text-destructive">{inventoryError(validation.error)}</p>}
      {recount && product.reconteo_nota && <p className="inventory-review-product-note">{product.reconteo_nota}</p>}
      {history.length > 1 && (
        <details className="inventory-review-history">
          <summary>Conteos de esta persona ({history.length})</summary>
          <ol>{history.map((count, index) => {
            const countTime = formatInventoryDateTime(count.contado_en)
            return <li key={`${count.contado_en}-${index}`}>{displayAmount(count.cantidad)}{countTime ? ` (${countTime})` : ''}</li>
          })}</ol>
        </details>
      )}
    </li>
  )
}

function ReviewEmployee({ person, products, filtered, first, searching, searchQuery, closed, hideAmounts, onAction }) {
  const [open, setOpen] = useState(first)
  const [visibleActive, setVisibleActive] = useState(VISIBLE_PRODUCTS)
  const [visibleDone, setVisibleDone] = useState(VISIBLE_PRODUCTS)
  const ordered = products
    .map((product) => ({
      product,
      priority: reviewProductPriority(product, person.id),
      rank: searching ? inventoryProductMatchRank(product, searchQuery) : 0,
    }))
    .sort((left, right) => (searching ? left.rank - right.rank : 0) || left.priority - right.priority || compareProductsAlpha(left.product, right.product))
  const searchList = searching ? ordered.map(({ product }) => product) : []
  const activeProducts = searching ? [] : ordered.filter(({ priority }) => priority < 2).map(({ product }) => product)
  const doneProducts = searching ? [] : ordered.filter(({ priority }) => priority === 2).map(({ product }) => product)
  const [doneOpen, setDoneOpen] = useState(false)
  const showDone = doneOpen || activeProducts.length === 0
  const countLabel = filtered
    ? `${products.length} ${products.length === 1 ? 'producto' : 'productos'}`
    : `${person.total} ${person.total === 1 ? 'producto contado' : 'productos contados'}`
  return (
    <details className="inventory-review-employee" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="inventory-review-person"><span>{person.nombre}</span>{person.usuario && <small>{person.usuario}</small>}</span>
        <span>{countLabel}</span>
        <ChevronDown aria-hidden="true" className="inventory-review-chevron h-4 w-4" />
      </summary>
      {open && <div className="inventory-review-employee-body">
        {searching && searchList.length > 0 && <>
          <ul className="inventory-review-products">
            {searchList.slice(0, visibleActive).map((product) => <ReviewProduct key={product.id} product={product} personId={person.id} closed={closed} hideAmounts={hideAmounts} onAction={onAction} />)}
          </ul>
          {visibleActive < searchList.length && <Button type="button" variant="outline" className="inventory-review-more" onClick={() => setVisibleActive((count) => count + VISIBLE_PRODUCTS)}>Ver más productos ({searchList.length - visibleActive})</Button>}
        </>}
        {!searching && activeProducts.length > 0 && <>
          <ul className="inventory-review-products">
            {activeProducts.slice(0, visibleActive).map((product) => <ReviewProduct key={product.id} product={product} personId={person.id} closed={closed} hideAmounts={hideAmounts} onAction={onAction} />)}
          </ul>
          {visibleActive < activeProducts.length && <Button type="button" variant="outline" className="inventory-review-more" onClick={() => setVisibleActive((count) => count + VISIBLE_PRODUCTS)}>Ver más productos ({activeProducts.length - visibleActive})</Button>}
        </>}
        {!searching && doneProducts.length > 0 && (
          <details className="inventory-review-done" open={showDone} onToggle={(event) => setDoneOpen(event.currentTarget.open)}>
            <summary>
              <span>Ya validados y atendidos ({doneProducts.length})</span>
              <ChevronDown aria-hidden="true" className="inventory-review-chevron h-4 w-4" />
            </summary>
            {showDone && <div className="inventory-review-done-body">
              <ul className="inventory-review-products">
                {doneProducts.slice(0, visibleDone).map((product) => <ReviewProduct key={product.id} product={product} personId={person.id} closed={closed} hideAmounts={hideAmounts} onAction={onAction} />)}
              </ul>
              {visibleDone < doneProducts.length && <Button type="button" variant="outline" className="inventory-review-more" onClick={() => setVisibleDone((count) => count + VISIBLE_PRODUCTS)}>Ver más validados ({doneProducts.length - visibleDone})</Button>}
            </div>}
          </details>
        )}
      </div>}
    </details>
  )
}

export default function InventoryReview({ inventoryId, summary, onAction, onOpenAssignment }) {
  const [search, setSearch] = useState('')
  const [selectedLetter, setSelectedLetter] = useState('')
  const { hidden: hideAmounts, toggle: toggleHideAmounts } = useInventoryPrivacy()
  const client = useQueryClient()
  const baseUrl = `/api/inventario/${inventoryId}`
  const closed = summary.inventario.estado === 'cerrado'
  const actionPending = useRef(false)
  const review = useQuery({
    queryKey: ['inventario', 'revision', inventoryId],
    queryFn: async ({ signal }) => (await api.get(`${baseUrl}/revision`, { signal })).data.data,
    retry: false,
    refetchInterval: 15_000,
  })
  useInventoryLiveSync(inventoryId, { enabled: !closed })
  const complete = useMutation({
    mutationFn: async () => (await api.post(`${baseUrl}/completar-ceros`)).data.data,
    onSuccess: () => client.invalidateQueries({ queryKey: ['inventario'] }),
    onSettled: () => { actionPending.current = false },
  })
  const people = review.data?.usuarios || []
  const uniqueProducts = new Map()
  for (const person of people) {
    for (const product of person.productos) {
      if (!uniqueProducts.has(product.id)) uniqueProducts.set(product.id, product)
    }
  }
  const letterMap = new Map()
  let totalValidated = 0
  for (const product of uniqueProducts.values()) {
    const letter = productLetter(product)
    const entry = letterMap.get(letter) || { letter, total: 0, validated: 0 }
    entry.total += 1
    if (product.cantidad_actual != null && !product.reconteo_pendiente && (product.validado || product.cero_completado)) {
      entry.validated += 1
      totalValidated += 1
    }
    letterMap.set(letter, entry)
  }
  const availableLetters = [...letterMap.values()]
    .map((entry) => ({ ...entry, complete: entry.total > 0 && entry.validated >= entry.total }))
    .sort((left, right) => Number(left.complete) - Number(right.complete) || compareLetters(left.letter, right.letter))
  const activeLetter = availableLetters.some((item) => item.letter === selectedLetter) ? selectedLetter : ''
  const zeroCount = [...uniqueProducts.values()].filter((product) => product.cantidad_actual === 0 && !product.cero_completado && !product.reconteo_pendiente).length
  const query = normalizeSearchText(search)
  const matchesPerson = (person) => [person.nombre, person.usuario].some((value) => normalizeSearchText(value).includes(query))
  const groups = people.map((person, index) => {
    const byLetter = activeLetter ? person.productos.filter((product) => productLetter(product) === activeLetter) : person.productos
    if (!query) return { person, products: byLetter, bestRank: 0, index }
    const personMatch = matchesPerson(person)
    const products = personMatch
      ? byLetter
      : byLetter.filter((product) => inventoryProductMatchRank(product, search) < Infinity)
    const bestProductRank = products.reduce((best, product) => Math.min(best, inventoryProductMatchRank(product, search)), Infinity)
    const bestRank = Number.isFinite(bestProductRank) ? bestProductRank : (personMatch ? 8 : Infinity)
    return { person, products, bestRank, index }
  })
    .filter((group) => group.products.length)
    .sort((left, right) => (query ? left.bestRank - right.bestRank : 0) || left.index - right.index)
  const assignments = (summary.letras || [])
    .filter((letter) => letter.asignacion_id)
    .sort((left, right) => Number(left.estado === 'aprobada') - Number(right.estado === 'aprobada') || compareLetters(left.letra, right.letra))

  function completeZeros() {
    if (actionPending.current) return
    actionPending.current = true
    complete.mutate()
  }

  function approve(letter) {
    onAction({
      title: `Aprobar letra ${letter.letra}`,
      description: 'Confirma que revisaste las cantidades de esta letra.',
      url: `/api/inventario/asignaciones/${letter.asignacion_id}/revisar`,
      payload: { accion: 'aprobar' },
      submitLabel: 'Aprobar conteo',
    })
  }

  return (
    <section aria-labelledby="inventory-review-title" className="inventory-review-layout">
      <div className="inventory-review-header">
        <div><h2 id="inventory-review-title">Revisar conteos</h2><p>Consulta los productos contados por cada persona.</p></div>
        <div className="inventory-review-header-actions">
          <Button type="button" variant={hideAmounts ? 'default' : 'outline'} aria-pressed={hideAmounts} onClick={toggleHideAmounts} className="inventory-review-row-action">
            {hideAmounts ? <Eye aria-hidden="true" className="h-4 w-4" /> : <EyeOff aria-hidden="true" className="h-4 w-4" />}
            {hideAmounts ? 'Mostrar cantidades' : 'Ocultar cantidades'}
          </Button>
          <Button type="button" onClick={completeZeros} disabled={closed || !zeroCount || complete.isPending} className="inventory-review-row-action">
            <CheckCheck aria-hidden="true" className="h-4 w-4" />{complete.isPending ? 'Guardando…' : `Completar productos en cero${zeroCount ? ` (${zeroCount})` : ''}`}
          </Button>
        </div>
      </div>
      {complete.error && <p role="alert" className="inventory-note text-destructive">{inventoryError(complete.error)}</p>}
      {complete.isSuccess && <p role="status" className="inventory-review-confirmed">{complete.data.completados === 1 ? '1 producto quedó completado.' : `${complete.data.completados} productos quedaron completados.`} Consulta la lista en <Link to="/inventario/productos-en-cero">Productos en cero</Link>.</p>}
      {assignments.length > 0 && <details className="inventory-review-employee inventory-review-assignments">
        <summary><span className="inventory-review-person">Asignaciones de la jornada</span><span>{assignments.filter((letter) => letter.estado === 'en_revision').length} por aprobar</span><ChevronDown aria-hidden="true" className="inventory-review-chevron h-4 w-4" /></summary>
        <ul>
          {assignments.map((letter) => <li key={letter.asignacion_id}>
            <p><strong>Letra {letter.letra}</strong> <span>{letter.empleado} · {inventoryStates[letter.estado]}</span></p>
            {!closed && letter.estado === 'en_revision' && <Button type="button" onClick={() => approve(letter)}>Aprobar letra {letter.letra}</Button>}
            <Button type="button" variant="outline" onClick={() => onOpenAssignment(letter.asignacion_id)}>Abrir letra {letter.letra}</Button>
          </li>)}
        </ul>
      </details>}
      {review.isLoading && <p role="status" className="inventory-empty">Cargando conteos…</p>}
      {review.error && <div role="alert" className="inventory-empty"><p>{inventoryError(review.error)}</p><Button type="button" variant="outline" className="mt-3" onClick={() => review.refetch()}>Reintentar</Button></div>}
      {availableLetters.length > 0 && <nav aria-label="Filtrar revisión por letra" className="inventory-review-letters">
        <Button type="button" size="sm" variant={activeLetter === '' ? 'default' : 'outline'} aria-pressed={activeLetter === ''} className="inventory-review-letter-tab" onClick={() => setSelectedLetter('')}>
          <span>Todas</span>
          <small>{totalValidated}/{uniqueProducts.size}</small>
        </Button>
        {availableLetters.map(({ letter, total, validated, complete }) => {
          const active = activeLetter === letter
          return <Button key={letter} type="button" size="sm" variant={active ? 'default' : 'outline'} aria-pressed={active} title={complete ? `Letra ${letter} completa` : undefined} className={`inventory-review-letter-tab${complete ? ' is-complete' : ''}`} onClick={() => setSelectedLetter(letter)}>
            <span>Letra {letter}</span>
            <small>{validated}/{total}</small>
            {complete && <Check aria-hidden="true" className="h-3.5 w-3.5" />}
          </Button>
        })}
      </nav>}
      {people.length > 0 && <div className="inventory-review-search-row">
        <label className="inventory-review-search">
          <span>Buscar empleado o producto</span>
          <span className="inventory-review-search-field">
            <Search aria-hidden="true" className="h-4 w-4" />
            <input type="search" className={inventoryField} value={search} onChange={(event) => setSearch(event.target.value)} />
          </span>
        </label>
        <InventoryBarcodeScanner onDetected={(code) => { setSelectedLetter(''); setSearch(code) }} />
      </div>}
      {review.data && !groups.length && <p className="inventory-empty">{query ? (activeLetter ? `No encontramos productos en la letra ${activeLetter} con esa búsqueda.` : 'No encontramos empleados ni productos con esa búsqueda.') : 'Aquí aparecerán los productos conforme el equipo guarde sus conteos.'}</p>}
      <div className="inventory-review-layout">
        {groups.map(({ person, products }, index) => <ReviewEmployee key={`${person.id}:${activeLetter}:${query}`} person={person} products={products} filtered={Boolean(activeLetter || query)} first={!!query || !!activeLetter || index === 0} searching={!!query} searchQuery={search} closed={closed} hideAmounts={hideAmounts} onAction={onAction} />)}
      </div>
    </section>
  )
}
