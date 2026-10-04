import { useEffect, useId, useRef, useState } from 'react'
import { Accessibility, Contrast, RotateCcw, Type } from 'lucide-react'
import { STORAGE_KEY, textSizes, readPreferences, applyPreferences } from '@/lib/accessibilityPreferences'

export default function AccessibilityMenu({ className = '' }) {
  const [open, setOpen] = useState(false)
  const [preferences, setPreferences] = useState(readPreferences)
  const menuRef = useRef(null)
  const panelRef = useRef(null)
  const triggerRef = useRef(null)
  const panelId = useId()

  useEffect(() => {
    applyPreferences(preferences)
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
    } catch {
      // El sistema sigue siendo utilizable aunque el navegador no permita guardar preferencias.
    }
  }, [preferences])

  useEffect(() => {
    if (!open) return undefined
    panelRef.current?.querySelector('button')?.focus()
    const closeFromOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpen(false)
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeFromOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeFromOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  const reset = () => setPreferences({ textSize: 'normal', highContrast: false, reduceMotion: false, reduceTransparency: false })

  return (
    <div ref={menuRef} className={`relative ${className}`}>
      {open && (
        <section ref={panelRef} id={panelId} aria-label="Opciones de lectura" onKeyDown={(event) => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus() }
        }} className="glass-panel absolute bottom-full left-0 z-50 mb-2 max-h-[calc(100vh-8rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border p-4 text-popover-foreground shadow-lg">
          <div className="flex items-start gap-3">
            <div><h2 className="font-semibold">Lectura y accesibilidad</h2><p className="mt-1 text-sm leading-5 text-muted-foreground">Ajusta la lectura en esta PC.</p></div>
          </div>
          <div className="mt-4 grid gap-4 text-sm">
            <fieldset>
              <legend className="mb-2 flex items-center gap-2 font-medium"><Type aria-hidden="true" className="h-4 w-4" />Tamaño de letra</legend>
              <div className="grid grid-cols-3 gap-2">
                {textSizes.map((option) => <button key={option.value} type="button" aria-pressed={preferences.textSize === option.value} onClick={() => setPreferences((current) => ({ ...current, textSize: option.value }))} className={`min-h-11 rounded-md border px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${preferences.textSize === option.value ? 'border-primary bg-accent text-primary' : 'border-border bg-card text-foreground hover:bg-muted'}`}>{option.label}</button>)}
              </div>
            </fieldset>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-3 py-2 font-medium">
              <span className="flex items-center gap-2"><Contrast aria-hidden="true" className="h-4 w-4 text-primary" />Alto contraste</span>
              <input type="checkbox" checked={preferences.highContrast} onChange={(event) => setPreferences((current) => ({ ...current, highContrast: event.target.checked }))} className="h-5 w-5 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-3 py-2 font-medium">
              <span>Reducir animaciones</span>
              <input type="checkbox" checked={preferences.reduceMotion} onChange={(event) => setPreferences((current) => ({ ...current, reduceMotion: event.target.checked }))} className="h-5 w-5 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
              <span><span className="block font-medium">Reducir transparencias</span><span className="mt-1 block text-xs text-muted-foreground">Superficies sólidas para esta PC.</span></span>
              <input type="checkbox" checked={preferences.reduceTransparency} onChange={(event) => setPreferences((current) => ({ ...current, reduceTransparency: event.target.checked }))} className="h-5 w-5 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </label>
            <button type="button" onClick={reset} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-card px-3 font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><RotateCcw aria-hidden="true" className="h-4 w-4" />Restablecer ajustes</button>
          </div>
        </section>
      )}
      <button ref={triggerRef} type="button" aria-label="Abrir opciones de lectura y accesibilidad" aria-controls={panelId} aria-expanded={open} onClick={() => setOpen((value) => !value)} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        <Accessibility aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px]" />
        <span>Lectura</span>
      </button>
    </div>
  )
}
