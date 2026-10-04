import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { filterNavigation } from './navigation'

export default function ModuleSearch({ open, onOpenChange, items, onNavigate, returnFocusRef }) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef(null)
  const resultsRef = useRef(null)
  const results = filterNavigation(items, query)
  const selectedIndex = Math.min(activeIndex, Math.max(0, results.length - 1))

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
    }
  }, [open])

  useEffect(() => {
    resultsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex, query])

  function choose(item) {
    if (!item) return
    onOpenChange(false)
    onNavigate(item.path)
  }

  function handleKeyboard(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length) {
        setActiveIndex((index) => (Math.min(index, results.length - 1) + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(results[selectedIndex])
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="module-search-modal gap-0 p-0 sm:max-w-xl"
        onOpenAutoFocus={(event) => { event.preventDefault(); inputRef.current?.focus() }}
        onCloseAutoFocus={(event) => { event.preventDefault(); returnFocusRef.current?.focus() }}
      >
        <div className="module-search-heading">
          <div className="module-search-mark"><Search aria-hidden="true" className="h-5 w-5" /></div>
          <div>
            <DialogTitle>Ir a un módulo</DialogTitle>
            <DialogDescription>Encuentra lo que necesitas hacer.</DialogDescription>
          </div>
        </div>
        <div className="module-search-input-wrap">
          <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}
            onKeyDown={handleKeyboard}
            role="combobox"
            aria-label="Buscar módulos"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls="module-search-results"
            aria-activedescendant={results.length ? `module-result-${selectedIndex}` : undefined}
            placeholder="Busca clientes, facturas, inventario…"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent py-3 text-base text-foreground outline-none"
          />
        </div>
        <div className="module-search-results custom-scrollbar" ref={resultsRef}>
          <p className="module-search-result-caption" aria-live="polite">
            {query.trim() ? `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}` : 'Módulos disponibles'}
          </p>
          <div id="module-search-results" role="listbox" aria-label="Módulos disponibles">
            {results.map((item, index) => {
              const Icon = item.icon
              return (
                <button
                  key={item.path}
                  id={`module-result-${index}`}
                  type="button"
                  role="option"
                  aria-selected={index === selectedIndex}
                  tabIndex={-1}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(item)}
                  className="module-search-result"
                >
                  <span className="module-search-result-icon"><Icon aria-hidden="true" className="h-[19px] w-[19px]" /></span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block text-sm font-semibold">{item.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{item.description}</span>
                  </span>
                  <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              )
            })}
          </div>
          {!results.length && (
            <div className="px-4 py-8 text-center">
              <p className="text-sm font-semibold">No encontramos ese módulo</p>
              <p className="mt-1 text-sm text-muted-foreground">Prueba con clientes, productos o facturas.</p>
            </div>
          )}
        </div>
        <div className="module-search-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> Elegir</span>
          <span><kbd>Enter</kbd> Abrir</span>
          <span><kbd>Esc</kbd> Cerrar</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
