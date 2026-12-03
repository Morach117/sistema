import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Check } from 'lucide-react'
import api from '@/lib/api'
import { Button } from '@/components/ui/button'
import { inventoryError, inventoryField } from './inventoryUtils'

export default function InventoryLetters({ summary }) {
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
  return (
    <section className="grid gap-5">
      <form className="workspace-panel grid gap-4 rounded-xl p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); if (!mutation.isPending && employee && selected.length) mutation.mutate() }}>
        <div><h2 className="font-semibold">Reparte los productos entre tu equipo</h2><p className="mt-1 text-sm text-muted-foreground">Elige una persona, marca sus letras y guarda la asignación. Las cantidades guardadas se conservan al cambiar de responsable.</p></div>
        <label className="grid max-w-md gap-2 text-sm font-semibold">Empleado responsable<select aria-label="Empleado responsable" value={employee} onChange={(event) => setEmployee(event.target.value)} className={inventoryField} disabled={closed || mutation.isPending}><option value="">Selecciona un empleado</option>{(summary.empleados || []).map((person) => <option key={person.id} value={person.id}>{person.nombre} ({person.usuario})</option>)}</select></label>
        <p className="text-sm text-muted-foreground">Si no aparece un empleado, activa su permiso «Inventario físico» en <Link to="/usuarios" className="font-semibold text-primary underline underline-offset-4">Gestión Usuarios</Link>. Después debe volver a iniciar sesión.</p>
        <fieldset><legend className="mb-3 text-sm font-semibold">Letras de los productos</legend><div className="inventory-alphabet">{letters.map((letter) => {
          const selectable = !closed && (!letter.estado || letter.estado === 'pendiente')
          const checked = selected.includes(letter.letra)
          return <label key={letter.letra} className={`inventory-alphabet-letter ${checked ? 'is-selected' : ''} ${!selectable ? 'is-locked' : ''}`}><input type="checkbox" aria-label={`Seleccionar letra ${letter.letra}`} checked={checked} disabled={!selectable || mutation.isPending} onChange={(event) => setSelected((current) => event.target.checked ? [...current, letter.letra] : current.filter((value) => value !== letter.letra))} /><strong>{letter.letra}</strong><span>{letter.total} productos</span><small>{letter.empleado || 'Disponible'}</small>{checked && <Check aria-hidden="true" className="h-4 w-4" />}</label>
        })}</div></fieldset>
        <div className="flex flex-wrap items-center gap-3"><Button type="submit" disabled={closed || !employee || !selected.length || mutation.isPending}>{mutation.isPending ? 'Asignando…' : 'Asignar letras seleccionadas'}</Button><span className="text-sm text-muted-foreground">{selected.length} seleccionada(s)</span></div>
        {mutation.error && <p role="alert" className="text-sm text-destructive">{inventoryError(mutation.error)}</p>}
        {message && <p role="status" className="text-sm text-primary">{message}</p>}
      </form>
    </section>
  )
}
