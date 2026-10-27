import {
  ArrowLeftRight, ArrowRightLeft, ArrowUpToLine, ContactRound, History, LayoutDashboard,
  ClipboardCheck, MessageSquareWarning, Package, PackageOpen, ScanBarcode, Search,
  Settings2, ShieldAlert, TrendingUp, Users,
} from 'lucide-react'

export const primaryItems = [
  { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, description: 'Resumen y tareas del día', keywords: 'inicio resumen pendientes' },
  { name: 'Bodega / Inventario', path: '/bodega', icon: Package, description: 'Consulta existencias y movimientos', keywords: 'stock productos almacen almacén' },
  { name: 'Inventario físico', path: '/inventario', icon: ClipboardCheck, description: 'Asigna letras, cuenta productos y revisa diferencias', keywords: 'conteo empleados letras existencias contar revisión inventario' },
  { name: 'Generar Traspaso', path: '/traspasos', icon: ArrowLeftRight, description: 'Envía productos a otra sucursal', keywords: 'envio envío transferir sucursal' },
  { name: 'Captura Inteligente', path: '/captura', icon: ScanBarcode, description: 'Escanea y registra productos', keywords: 'scanner codigo código barras cantidades' },
  { name: 'Recepción (Activos)', path: '/recepciones', icon: PackageOpen, description: 'Revisa facturas y recibe mercancía', keywords: 'recepciones facturas proveedores xml entrada mercancía' },
  { name: 'Avisos de Precios', path: '/avisos-precios', icon: TrendingUp, description: 'Confirma cambios de precio por sucursal', keywords: 'recepciones aumento venta precio confirmar pendientes sucursales' },
  { name: 'Historial de Recepciones', path: '/historial-recepciones', icon: History, description: 'Consulta recepciones terminadas', keywords: 'facturas finalizadas historial' },
  { name: 'Reclamaciones', path: '/reclamaciones', icon: MessageSquareWarning, description: 'Da seguimiento a diferencias', keywords: 'faltantes incidencias diferencias proveedores' },
  { name: 'Clientes', path: '/clientes', icon: ContactRound, description: 'Busca clientes y registra sus compras', keywords: 'ventas ticket folio compradores telefono teléfono' },
]

export const adminItems = [
  { name: 'Auditoría de Captura', path: '/auditoria', icon: ShieldAlert, description: 'Revisa las capturas registradas', keywords: 'revision revisión capturas registros' },
  { name: 'Auditoría Traspasos', path: '/admin-traspasos', icon: ArrowRightLeft, description: 'Revisa los traspasos entre sucursales', keywords: 'revision revisión envios envíos transferencias' },
  { name: 'Catálogo Maestro', path: '/catalogo', icon: Search, description: 'Administra el catálogo de productos', keywords: 'productos articulos artículos codigos códigos' },
  { name: 'Evolución Precios', path: '/evolucion-precios', icon: TrendingUp, description: 'Compara costos a través del tiempo', keywords: 'costos precios historial descuentos proveedores' },
  { name: 'Gestión Usuarios', path: '/usuarios', icon: Users, description: 'Administra usuarios y permisos', keywords: 'personal cuentas acceso empleados' },
  { name: 'Configuración de Clientes', path: '/clientes-configuracion', icon: Settings2, description: 'Configura la sincronización de clientes', keywords: 'lan red sincronizar estaciones' },
  { name: 'Actualizaciones', path: '/actualizaciones', icon: ArrowUpToLine, description: 'Busca e instala nuevas versiones del sistema', keywords: 'actualizar version versión mantenimiento reiniciar respaldo' },
]

export function searchableText(value) {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

export function filterNavigation(items, query) {
  const terms = searchableText(query).split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const text = searchableText(`${item.name} ${item.description} ${item.keywords || ''}`)
    return terms.every((term) => text.includes(term))
  })
}
