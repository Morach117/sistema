import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Check, ChevronRight, UserRound } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField, inventoryStates } from './inventoryUtils'

export default function InventoryLetters({ summary, isAdmin, assigning, onOpen }) {
  const [employee, setEmployee] = useState('')
  const [selected, setSelected] = useState([])
  const [message, setMessage] = useState('')
  const client = useQueryClient()
  const closed = summary.inventario.estado === 'cerrado'
  const mutation = useMutation({
    mutationFn: async () => (await api.post(`/api/inventario/${summary.inventario.id}/asignaciones`, { usuarioId: Number(employee), letras: selected })).data.data,
    onSuccess: (result) => { setSelected([]); setMessage(`${result.asignadas} letra(s) asignadas.`); client.invalidateQueries({ queryKey: ['inventario'] }) },
  })
  const letters = summary.letras || []
  const assigned = letters.filter((letter) => letter.asignacion_id)
  const total = letters.reduce((sum, letter) => sum + Number(letter.total), 0)
  const counted = letters.reduce((sum, letter) => sum + Number(letter.contados), 0)
  return (
    <section className="grid gap-5">
      <div className="inventory-progress-panel"><div><h2 className="font-semibold">{assigning ? 'Distribuir el trabajo' : isAdmin ? 'Revisar los conteos' : 'Mis letras asignadas'}</h2><p className="mt-1 text-sm text-muted-foreground">{counted} de {total} productos contados{!isAdmin && ' en tus letras'}.</p></div><progress aria-label="Avance de productos contados" value={counted} max={total || 1} className="inventory-progress" /></div>
      {assigning && <form className="workspace-panel grid gap-4 rounded-xl p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); if (!mutation.isPending && employee && selected.length) mutation.mutate() }}>
        <div><h3 className="font-semibold">Asignar por inicial de la descripción</h3><p className="mt-1 text-sm text-muted-foreground">Selecciona las letras abajo y su responsable. Reasignar conserva las cantidades registradas.</p></div>
        <label className="grid max-w-md gap-2 text-sm font-semibold">Empleado responsable<select aria-label="Empleado responsable" value={employee} onChange={(event) => setEmployee(event.target.value)} className={inventoryField} disabled={closed || mutation.isPending}><option value="">Selecciona un empleado</option>{(summary.empleados || []).map((person) => <option key={person.id} value={person.id}>{person.nombre} ({person.usuario})</option>)}</select></label>
        <p className="text-sm text-muted-foreground">Si no aparece un empleado, activa su permiso «Inventario físico» en <Link to="/usuarios" className="font-semibold text-primary underline underline-offset-4">Gestión Usuarios</Link>. Después debe volver a iniciar sesión.</p>
        <div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={closed || !employee || !selected.length || mutation.isPending}>{mutation.isPending ? 'Asignando…' : 'Asignar letras seleccionadas'}</Button><span className="text-sm text-muted-foreground">{selected.length} seleccionada(s)</span></div>
        {mutation.error && <p role="alert" className="text-sm text-destructive">{inventoryError(mutation.error)}</p>}
        {message && <p role="status" className="text-sm text-primary">{message}</p>}
      </form>}
      {letters.length === 0 && <div className="inventory-empty"><h3 className="font-semibold">Todavía no tienes letras asignadas</h3><p className="mt-2 text-sm text-muted-foreground">El administrador debe asignarte una letra de esta jornada para comenzar.</p></div>}
      {!assigning && isAdmin && !assigned.length && letters.length > 0 && <p className="inventory-empty text-sm text-muted-foreground">Primero asigna letras a tus empleados en la vista Asignar letras.</p>}
      <div className="inventory-letter-grid">{(assigning ? letters : isAdmin ? assigned : letters).map((letter) => {
        const checked = selected.includes(letter.letra)
        const selectable = !closed && (!letter.estado || letter.estado === 'pendiente')
        const label = `${isAdmin ? 'Revisar' : 'Contar'} letra ${letter.letra}`
        return <article key={letter.letra} className={`inventory-letter ${checked ? 'is-selected' : ''}`}>
          <div className="flex items-start justify-between gap-3"><span className="inventory-initial">{letter.letra}</span><span className={`inventory-status inventory-status-${letter.estado || 'libre'}`}>{letter.asignacion_id ? inventoryStates[letter.estado] || letter.estado : 'Sin asignar'}</span></div>
          <p className="mt-4 flex items-center gap-2 text-sm font-semibold"><UserRound aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="break-words">{letter.empleado || 'Sin responsable'}</span></p>
          <p className="mt-2 text-sm text-muted-foreground">{letter.contados} / {letter.total} contados{isAdmin && Number(letter.diferencias) > 0 ? ` · ${letter.diferencias} con diferencia` : ''}</p>
          <progress aria-label={`Avance de letra ${letter.letra}`} value={Number(letter.contados)} max={Number(letter.total) || 1} className="inventory-progress mt-3" />
          {letter.nota_revision && <p className="inventory-note mt-3 break-words text-sm">Revisar: {letter.nota_revision}</p>}
          {assigning ? <label className={`inventory-select-letter mt-4 ${!selectable ? 'opacity-50' : ''}`}><input type="checkbox" checked={checked} disabled={!selectable || mutation.isPending} onChange={(event) => setSelected((current) => event.target.checked ? [...current, letter.letra] : current.filter((value) => value !== letter.letra))} /><span>Seleccionar letra {letter.letra}</span>{checked && <Check aria-hidden="true" className="ml-auto h-4 w-4" />}</label> : <Button type="button" variant="outline" className="mt-4 w-full justify-between gap-2" aria-label={label} onClick={() => onOpen(letter.asignacion_id)}>{label}<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button>}
        </article>
      })}</div>
    </section>
  )
}
