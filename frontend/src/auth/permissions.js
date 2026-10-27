export function canAccess(user, module) {
  if (!user || !module) return false
  if (user.rol === 'admin') return true
  if (ADMIN_ONLY_MODULES.has(module)) return false
  const permission = module === 'avisos-precios' ? 'recepciones' : module
  return Array.isArray(user.permisos) && user.permisos.includes(permission)
}

const ADMIN_ONLY_MODULES = new Set(['clientes-configuracion', 'actualizaciones'])

export const EMPLOYEE_PERMISSION_OPTIONS = Object.freeze([
  { module: 'dashboard', label: 'Dashboard' },
  { module: 'bodega', label: 'Bodega' },
  { module: 'inventario', label: 'Inventario físico' },
  { module: 'traspasos', label: 'Traspasos' },
  { module: 'captura', label: 'Captura' },
  { module: 'recepciones', label: 'Recepciones' },
  { module: 'historial-recepciones', label: 'Historial Recepciones' },
  { module: 'reclamaciones', label: 'Reclamaciones' },
  { module: 'clientes', label: 'Clientes' },
])

const ROUTABLE_MODULES = new Set([
  'dashboard',
  'bodega',
  'inventario',
  'traspasos',
  'captura',
  'recepciones',
  'avisos-precios',
  'historial-recepciones',
  'reclamaciones',
  'catalogo',
  'evolucion-precios',
  'usuarios',
  'auditoria',
  'admin-traspasos',
  'clientes',
  'clientes-configuracion',
  'actualizaciones',
])

export function defaultPathFor(user) {
  if (user?.rol === 'admin') return '/dashboard'
  const firstPermission = user?.permisos?.find(
    (module) => ROUTABLE_MODULES.has(module) && canAccess(user, module),
  )
  return firstPermission ? `/${firstPermission}` : '/login'
}
