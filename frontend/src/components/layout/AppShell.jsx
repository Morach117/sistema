import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, LogOut, Menu, Package, Search, X } from 'lucide-react'
import { canAccess } from '@/auth/permissions'
import { clearSession } from '@/auth/session'
import { useSession } from '@/auth/useSession'
import AccessibilityMenu from '../AccessibilityMenu'
import ThemeToggle from './ThemeToggle'
import ModuleSearch from './ModuleSearch'
import { adminItems, primaryItems } from './navigation'
import './AppShell.css'

const focusStyles = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

function canLeavePage() {
  return window.dispatchEvent(new CustomEvent('app:before-navigation', { cancelable: true }))
}

function NavigationLink({ item, active, onNavigate }) {
  const Icon = item.icon

  return (
    <Link
      to={item.path}
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
      className={`shell-navigation-link ${focusStyles} ${active ? 'is-active' : ''}`}
    >
      <Icon aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px] shrink-0" />
      <span>{item.name}</span>
      {active && <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0" />}
    </Link>
  )
}

export default function AppShell({ children }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [moduleSearchOpen, setModuleSearchOpen] = useState(false)
  const moduleSearchTriggerRef = useRef(null)
  const mobileNavigationTriggerRef = useRef(null)
  const mobileNavigationRef = useRef(null)
  const mobileNavigationWasOpen = useRef(false)
  const user = useSession()?.user || {
    nombre: 'Usuario',
    rol: 'empleado',
    permisos: [],
  }
  const visiblePrimaryItems = primaryItems.filter((item) => canAccess(user, item.path.slice(1)))
  const visibleAdminItems = user.rol === 'admin' ? adminItems : []
  const visibleItems = [...visiblePrimaryItems, ...visibleAdminItems]
  const currentItem = visibleItems.find((item) => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`))
  const CurrentIcon = currentItem?.icon || Package
  const currentSection = adminItems.some((item) => item.path === currentItem?.path) ? 'Administración' : 'Operación diaria'
  const searchShortcut = location.pathname === '/clientes' ? 'Ctrl+Shift+K' : 'Ctrl+K'

  useEffect(() => {
    setMobileNavigationOpen(false)
    setModuleSearchOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const openModuleSearch = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.key?.toLowerCase() !== 'k' || event.altKey) return
      // Clientes already uses Ctrl+K to focus its directory search.
      if (location.pathname === '/clientes' && !event.shiftKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"]')) return
      if (mobileNavigationOpen || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"], .swal2-container')) return
      if (event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setModuleSearchOpen(true)
    }
    document.addEventListener('keydown', openModuleSearch, true)
    return () => document.removeEventListener('keydown', openModuleSearch, true)
  }, [location.pathname, mobileNavigationOpen])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined

    const desktopViewportQuery = window.matchMedia('(min-width: 1024px)')
    const closeAtDesktopWidth = (event) => {
      if (event.matches) setMobileNavigationOpen(false)
    }

    if (desktopViewportQuery.matches) setMobileNavigationOpen(false)
    if (typeof desktopViewportQuery.addEventListener === 'function') {
      desktopViewportQuery.addEventListener('change', closeAtDesktopWidth)
      return () => desktopViewportQuery.removeEventListener('change', closeAtDesktopWidth)
    }
    desktopViewportQuery.addListener?.(closeAtDesktopWidth)
    return () => desktopViewportQuery.removeListener?.(closeAtDesktopWidth)
  }, [])

  useEffect(() => {
    if (!mobileNavigationOpen) return undefined

    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMobileNavigationOpen(false)
    }

    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [mobileNavigationOpen])

  useEffect(() => {
    if (mobileNavigationOpen) {
      mobileNavigationRef.current?.focus()
    } else if (mobileNavigationWasOpen.current) {
      mobileNavigationTriggerRef.current?.focus()
    }

    mobileNavigationWasOpen.current = mobileNavigationOpen
  }, [mobileNavigationOpen])

  const handleLogout = () => {
    if (!canLeavePage()) return
    clearSession()
    navigate('/login')
  }

  const containDrawerFocus = (event) => {
    if (event.key !== 'Tab' || !mobileNavigationOpen) return

    const focusableElements = Array.from(mobileNavigationRef.current?.querySelectorAll(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ) || [])
    const firstElement = focusableElements[0]
    const lastElement = focusableElements[focusableElements.length - 1]

    if (!firstElement || !lastElement) {
      event.preventDefault()
      return
    }

    if (event.shiftKey && (document.activeElement === firstElement || document.activeElement === mobileNavigationRef.current)) {
      event.preventDefault()
      lastElement.focus()
    } else if (!event.shiftKey && (document.activeElement === lastElement || document.activeElement === mobileNavigationRef.current)) {
      event.preventDefault()
      firstElement.focus()
    }
  }

  return (
    <div className="app-shell relative flex h-dvh overflow-hidden font-sans text-foreground">
      <a
        href="#main-content"
        className={`sr-only z-50 rounded-lg bg-background px-4 py-3 text-foreground shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 ${focusStyles}`}
      >
        Saltar al contenido principal
      </a>

      {mobileNavigationOpen && (
        <button
          type="button"
          aria-label="Cerrar navegación"
          onClick={() => setMobileNavigationOpen(false)}
          className="fixed inset-0 z-20 bg-slate-950/40 lg:hidden"
        />
      )}

      <aside
        ref={mobileNavigationRef}
        id="application-navigation"
        role={mobileNavigationOpen ? 'dialog' : undefined}
        aria-label={mobileNavigationOpen ? 'Menú de aplicación' : undefined}
        aria-modal={mobileNavigationOpen ? 'true' : undefined}
        tabIndex="-1"
        onKeyDown={containDrawerFocus}
        className={`app-navigation fixed inset-y-0 left-0 z-30 flex w-[min(16rem,calc(100vw-3rem))] flex-col border-r border-border bg-card transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:translate-x-0 lg:visible ${
          mobileNavigationOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        <div className="shell-brand-row">
          <div className="shell-brand">
            <span className="shell-brand-mark" aria-hidden="true"><Package strokeWidth={1.6} className="h-6 w-6" /></span>
            <div className="min-w-0">
              <p className="shell-brand-caption">Papelería</p>
              <h1 className="shell-brand-name">Yazmín</h1>
            </div>
          </div>
          <ThemeToggle />
        </div>
        <p className="shell-brand-subtitle">Tu mesa de trabajo</p>

        <nav aria-label="Navegación principal" className="shell-navigation custom-scrollbar min-h-0 flex-1 overflow-y-auto">
          <p className="shell-nav-caption">Operación</p>
          {visiblePrimaryItems.map((item) => (
            <NavigationLink
              key={item.path}
              item={item}
              active={currentItem?.path === item.path}
              onNavigate={() => setMobileNavigationOpen(false)}
            />
          ))}

          {visibleAdminItems.length > 0 && (
            <div className="shell-admin-navigation">
              <p className="shell-nav-caption">
                Administración
              </p>
              <div>
                {visibleAdminItems.map((item) => (
                  <NavigationLink
                    key={item.path}
                    item={item}
                    active={currentItem?.path === item.path}
                    onNavigate={() => setMobileNavigationOpen(false)}
                  />
                ))}
              </div>
            </div>
          )}
        </nav>

        <div className="shell-account">
          <div className="shell-account-person">
            <div className="shell-account-avatar">
              {user.nombre.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{user.nombre}</p>
              <p className="truncate text-xs text-muted-foreground">
                {user.rol === 'admin' ? 'Administrador' : 'Empleado'}
              </p>
            </div>
          </div>
          <div className="shell-account-tools grid gap-1">
            <AccessibilityMenu />
            <button
              type="button"
              onClick={handleLogout}
              className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-transparent px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focusStyles}`}
            >
              <LogOut aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px]" />
              Cerrar sesión
            </button>
          </div>
        </div>
      </aside>

      <div inert={mobileNavigationOpen} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="shell-toolbar sticky top-0 z-10 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
          <button
            ref={mobileNavigationTriggerRef}
            type="button"
            aria-label={mobileNavigationOpen ? 'Cerrar navegación' : 'Abrir navegación'}
            aria-controls="application-navigation"
            aria-expanded={mobileNavigationOpen}
            onClick={() => setMobileNavigationOpen((open) => !open)}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-card lg:hidden ${focusStyles}`}
          >
            {mobileNavigationOpen
              ? <X aria-hidden="true" className="h-6 w-6" />
              : <Menu aria-hidden="true" className="h-6 w-6" />}
          </button>
          <span className="shell-route-icon hidden lg:inline-flex"><CurrentIcon aria-hidden="true" strokeWidth={1.75} className="h-[19px] w-[19px]" /></span>
          <div className="min-w-0">
            <p className="shell-route-caption">{currentSection}</p>
            <p className="truncate text-sm font-semibold">{currentItem?.name || 'Papelería Yazmín'}</p>
          </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              ref={moduleSearchTriggerRef}
              type="button"
              aria-label="Buscar módulos"
              title={`Ir a un módulo (${searchShortcut})`}
              onClick={() => setModuleSearchOpen(true)}
              className={`shell-search-trigger ${focusStyles}`}
            >
              <Search aria-hidden="true" strokeWidth={1.75} className="h-[18px] w-[18px] shrink-0" />
              <span className="hidden sm:inline">Ir a un módulo</span>
              <kbd className="hidden lg:inline-flex">{searchShortcut}</kbd>
            </button>
            <div className="lg:hidden"><ThemeToggle /></div>
          </div>
        </header>

        <main id="main-content" tabIndex="-1" className="app-content-scroll min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
      <ModuleSearch
        open={moduleSearchOpen}
        onOpenChange={setModuleSearchOpen}
        items={visibleItems}
        returnFocusRef={moduleSearchTriggerRef}
        onNavigate={(path) => { if (!canLeavePage()) return; setMobileNavigationOpen(false); navigate(path) }}
      />
    </div>
  )
}
