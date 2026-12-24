import { useState } from 'react'
import { ArrowRight, ClipboardCheck, RefreshCw, RotateCcw, UserRound } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError } from './inventoryUtils'

export default function InventoryOverview({ summary, onNavigate, onSynced }) {
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  const [syncError, setSyncError] = useState(null)
  const inventoryId = summary?.inventario?.id
  const closed = summary?.inventario?.estado === 'cerrado'
  const letters = summary.letras || []
  const total = letters.reduce((sum, row) => sum + Number(row.total || 0), 0)
  const counted = letters.reduce((sum, row) => sum + Number(row.contados || 0), 0)
  const unassigned = letters.filter((row) => !row.usuario_id).reduce((sum, row) => sum + Number(row.total || 0), 0)
  const recounts = letters.reduce((sum, row) => sum + Number(row.reconteos || 0), 0)
  const reviewing = letters.filter((row) => row.estado === 'en_revision').length
  const people = new Map()
  for (const letter of letters) {
    if (!letter.usuario_id) continue
    const person = people.get(letter.usuario_id) || { name: letter.empleado, letters: [], total: 0, counted: 0, recounts: 0 }
    person.letters.push(letter.letra)
    person.total += Number(letter.total || 0)
    person.counted += Number(letter.contados || 0)
    person.recounts += Number(letter.reconteos || 0)
    people.set(letter.usuario_id, person)
  }
  const percent = total ? Math.round(counted / total * 100) : 0

  async function syncCatalog() {
    if (!inventoryId || closed || syncing) return
    setSyncing(true)
    setSyncError(null)
    setSyncMessage('')
    try {
      const result = (await api.post(`/api/inventario/${inventoryId}/sincronizar-catalogo`, {})).data.data
      const added = Number(result?.agregados || 0)
      setSyncMessage(added > 0
        ? `Se agregaron ${added} ${added === 1 ? 'producto nuevo' : 'productos nuevos'} del catálogo a esta jornada.`
        : 'La jornada ya tiene todos los productos actuales del catálogo.')
      onSynced?.()
    } catch (failure) {
      setSyncError(failure)
    } finally {
      setSyncing(false)
    }
  }

  return <section className="grid gap-5" aria-label="Resumen del equipo">
    <div className="inventory-dashboard-progress workspace-panel">
      <div><p className="workspace-eyebrow">Avance de la jornada</p><h2>{percent}%</h2><p>{counted.toLocaleString('es-MX')} de {total.toLocaleString('es-MX')} productos contados</p></div>
      <div className="inventory-dashboard-progress-detail"><progress aria-label="Avance global" value={counted} max={total || 1} className="inventory-progress" /><p>El avance incluye los conteos recibidos por el servidor.</p><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => onNavigate('revision')}>Revisar conteos<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>{!closed && inventoryId && <Button type="button" variant="outline" className="gap-2" disabled={syncing} onClick={syncCatalog}><RefreshCw aria-hidden="true" className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />{syncing ? 'Sincronizando…' : 'Sincronizar catálogo'}</Button>}</div></div>
    </div>
    {syncMessage && <p role="status" className="inventory-note text-sm">{syncMessage}</p>}
    {syncError && <p role="alert" className="inventory-note text-sm text-destructive">{inventoryError(syncError)}</p>}
    <dl className="inventory-metrics">
      <div><dt>Faltan por contar</dt><dd>{Math.max(0, total - counted).toLocaleString('es-MX')}</dd></div>
      <div><dt>Letras para revisar</dt><dd>{reviewing}</dd></div>
      <div><dt>Productos aprobados</dt><dd>{Number(summary.exportacion?.total || 0).toLocaleString('es-MX')}</dd></div>
      <div><dt>Equipo asignado</dt><dd>{people.size}<span> {people.size === 1 ? 'persona' : 'personas'}</span></dd></div>
    </dl>
    {(unassigned > 0 || recounts > 0) && <div className="inventory-attention">
      {unassigned > 0 && <button onClick={() => onNavigate('asignar')}><UserRound aria-hidden="true" className="h-5 w-5" /><span>{unassigned} {unassigned === 1 ? 'producto' : 'productos'} sin responsable</span><ArrowRight aria-hidden="true" className="ml-auto h-4 w-4" /></button>}
      {recounts > 0 && <button onClick={() => onNavigate('revision')}><RotateCcw aria-hidden="true" className="h-5 w-5" /><span>{recounts} {recounts === 1 ? 'producto para reconteo' : 'productos para reconteo'}</span><ArrowRight aria-hidden="true" className="ml-auto h-4 w-4" /></button>}
    </div>}
    <div className="workspace-panel inventory-team-panel"><div className="inventory-panel-heading"><div><h2>Avance por persona</h2><p>Sus letras, productos contados y lo que falta.</p></div><Button variant="outline" onClick={() => onNavigate('asignar')}>Asignar letras</Button></div>
      {!people.size ? <div className="inventory-empty"><ClipboardCheck aria-hidden="true" className="mx-auto mb-3 h-7 w-7" /><p>Asigna las primeras letras para que tu equipo empiece.</p></div> : <ul className="inventory-team-list">{[...people].map(([id, person]) => <li key={id}>
        <span className="inventory-person-avatar" aria-hidden="true">{person.name?.slice(0, 1)}</span><div className="inventory-person-name"><h3>{person.name}</h3><p>Letras <strong>{person.letters.join(', ')}</strong>{person.recounts > 0 && ` · ${person.recounts} para reconteo`}</p></div>
        <div className="inventory-person-progress"><div><span>{person.counted} / {person.total} productos</span><strong>{person.total ? Math.round(person.counted / person.total * 100) : 0}%</strong></div><progress aria-label={`Avance de ${person.name}`} className="inventory-progress" value={person.counted} max={person.total || 1} /></div>
      </li>)}</ul>}
    </div>
  </section>
}
