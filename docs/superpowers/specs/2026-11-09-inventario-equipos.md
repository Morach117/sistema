# Inventario sencillo para el equipo

## Objetivo y alcance
Mejorar el módulo existente sin modificar existencias del catálogo. El empleado entra a sus letras, cuenta con números grandes y ve su avance. El administrador distribuye letras, revisa, pide reconteos, permite fotografías a usuarios concretos y descarga resultados aprobados. La tienda en línea queda fuera del alcance; las fotografías se vinculan por clave de producto para reutilizarlas.

## Capacidades y orden
1. `conteo-resiliente`: borradores persistentes por usuario/asignación, copia local de listas consultadas, reintento idempotente y conflictos visibles.
2. `fotografias-producto`: permiso independiente revocable, imagen validada y almacenamiento privado, vista previa y galería administrativa.
3. `control-equipo`: resumen, asignación, revisión y reconteo existentes, descargas nuevas/acumuladas.

## Contrato de interfaz
Conservar los colores y fuentes del sistema. La letra es el punto visual principal del empleado, seguida de porcentaje y cantidad pendiente. Los controles deben funcionar a 320 px con etiquetas claras y áreas táctiles de al menos 44 px. Distinguir guardado en dispositivo de confirmación del servidor. Conservar cero como cantidad válida y vacío como pendiente. El administrador tiene pestañas Resumen, Asignar letras, Revisión, Fotografías y Descargas.

## Criterios de aceptación
- Un corte de conexión y recarga recuperan las capturas locales de la cuenta y asignación correspondientes; nunca sobrescriben silenciosamente una revisión o reconteo posterior.
- El servidor reconoce un reintento de la misma operación y no duplica el movimiento.
- Sólo usuarios autorizados pueden subir fotos, comprobado por el servidor; imágenes privadas visibles en el inventario.
- El administrador ve avance por persona y global, asigna letras y solicita reconteos con motivo.
- Descarga de lote nuevo aprobado registra las versiones exportadas; descarga acumulada incluye todos los aprobados sin perder ceros iniciales.
- No añadir dependencias; migración aditiva, conservar histórico y datos existentes.

## Implementación y verificación
React/TanStack Query en `frontend/src/features/inventario`, Express/MySQL en `routes/inventario.js` y `services/inventario-service.js`, migraciones en `database/migrations`. Mantener estilo de funciones y validaciones existentes.

Comandos: `node --test`, `npm --prefix frontend run test -- --run`, `npm --prefix frontend run lint`, `npm --prefix frontend run build`. Pruebas de persistencia, conflictos, autorización y exportación; navegador Chromium con base temporal para conexión interrumpida, fotos y pantallas móvil/escritorio. No ejecutar escrituras de prueba en la base operativa.
