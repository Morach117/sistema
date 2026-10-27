# Inventario físico por letras

Módulo Node que utiliza las cuentas existentes y una fotografía de los productos de `cat_productos` al crear cada jornada. La letra corresponde a la inicial de la descripción, sin espacios al principio y en mayúsculas; las descripciones vacías se agrupan en `#`. Los conteos físicos se guardan separados de las existencias del catálogo.

## Para comenzar

1. En **Gestión Usuarios**, habilitar **Inventario físico** a cada empleado y pedirle que vuelva a iniciar sesión.
2. Abrir **Inventario físico → Nueva jornada** y escribir su nombre. Se incorporan todos los productos actuales del catálogo.
3. En **Asignar letras**, elegir al responsable, marcar las letras y pulsar **Asignar letras seleccionadas**. Reasignar una letra pendiente conserva sus cantidades y revoca el acceso al responsable anterior.

## Contar desde el teléfono

- Abrir una letra y escribir la **Cantidad real** de cada producto. Si no hay existencias, escribir **0**; dejar vacío significa que sigue sin contar. Se aceptan hasta dos decimales.
- El guardado automático escribe en MySQL al dejar de escribir durante unos 600 ms, al salir del campo o pulsar Enter. Esperar la señal **Guardado** antes de continuar. **Agregar nota** permite añadir una observación opcional.
- **Deshacer último guardado** revierte el último cambio confirmado mientras la vista de esa letra permanece abierta. **Descartar cambio** cancela una captura todavía no confirmada.
- Las cantidades pendientes sólo existen en memoria de la pantalla. No se escriben en localStorage, sessionStorage ni IndexedDB; se eliminan los borradores persistentes de la versión anterior. La sesión de acceso del sistema mantiene su funcionamiento habitual.
- Ante un error, se muestra **No se pudo guardar** y **Reintentar guardado**. Se bloquean las acciones de salida mientras exista una captura pendiente; se puede reintentar o descartarla. Sin conexión al servidor no se confirma un guardado. Cerrar forzosamente el navegador puede perder texto aún no enviado.
- Los productos solicitados para reconteo muestran **Volver a contar** y el motivo. El filtro del mismo nombre permite encontrarlos.
- Cuando todos estén guardados, pulsar **Enviar a revisión**. El empleado consulta las letras enviadas o aprobadas sin poder modificarlas hasta que el administrador solicite cambios.

## Revisión y correcciones

El administrador abre **Revisión** y una letra. Puede editar directamente cualquier cantidad mientras la jornada esté abierta, incluso si la letra ya fue enviada o aprobada. Cada corrección registra autor y cantidad anterior. Corregir una letra aprobada la regresa a **En revisión** y requiere aprobarla nuevamente.

**Mandar a reconteo** en un producto solicita contar sólo ese artículo. **Mandar letra a reconteo** solicita contar todos sus productos. Ambas acciones piden motivo y confirmación, conservan las cantidades anteriores en movimientos, vacían las cantidades afectadas, incrementan sus versiones y devuelven la letra al empleado. Guardar el nuevo conteo elimina su marca pendiente; deshacer ese guardado restaura la solicitud de reconteo.

La jornada sólo puede cerrarse con todas sus letras asignadas y aprobadas, sin cantidades ni reconteos pendientes. **Reabrir jornada** permite corregir o recontar después del cierre, conservando los resultados anteriores. Las letras corregidas deben aprobarse nuevamente antes de cerrar otra vez.

## Descargar Excel

**Descargar Excel** obtiene los productos aprobados de la jornada. Está disponible durante el avance y después del cierre; si todavía no hay aprobados, se informa al administrador. Corregir o mandar a reconteo una letra la retira del archivo hasta aprobarla nuevamente. Descargar no modifica los estados ni el catálogo.

El archivo real XLSX contiene:

- **Inventario Completo:** columnas `Codigo` y `Existencia`, como el proyecto anterior. El código de barras se conserva como texto; si falta, se utiliza la clave SICAR. La existencia exportada es el conteo físico aprobado.
- **Codigos con 0 Inicial:** aparece cuando existen códigos que empiezan con cero, conservando las mismas dos columnas.
- **Detalle:** clave SICAR, código, descripción, letra, existencia de referencia, conteo físico, diferencia, empleado y observación.

Los ceros físicos y decimales son números; los códigos conservan los ceros iniciales. Ningún texto del catálogo o de las observaciones se interpreta como fórmula de Excel.

## API

Base `/api/inventario`; JSON `{ success: true, data }` salvo la descarga binaria. Los empleados requieren el permiso `inventario` y sólo acceden a sus asignaciones. Las existencias de referencia y diferencias son exclusivas del administrador.

| Método y ruta | Función |
| --- | --- |
| `GET /` | Jornadas visibles para la cuenta |
| `POST / { nombre }` | Crear fotografía del catálogo, sólo administrador |
| `GET /:id/resumen` | Letras, responsables, progreso y reconteos |
| `POST /:id/asignaciones { usuarioId, letras }` | Asignar o reasignar letras pendientes |
| `GET /asignaciones/:id/productos` | Productos paginados; search, estado, limit, offset |
| `PUT /partidas/:id { cantidad, observacion, version }` | Guardado automático con versión y autor autenticado |
| `POST /movimientos/:id/deshacer` | Deshacer conteo propio vigente |
| `POST /partidas/:id/reconteo { nota, version }` | Reconteo de producto, sólo administrador |
| `POST /asignaciones/:id/enviar` | Enviar letra completa |
| `POST /asignaciones/:id/revisar { accion, nota }` | Aprobar, devolver o reconteo; sólo administrador |
| `POST /:id/cerrar` | Cerrar jornada completa |
| `POST /:id/reabrir` | Reabrir jornada cerrada |
| `GET /:id/exportar` | Descargar XLSX de aprobados, sólo administrador |

Estados de filtro: `todos`, `pendientes`, `contados`, `reconteo` y `diferencias` (este último sólo administrador). Las respuestas de producto incluyen cantidad, observacion, version, reconteo_pendiente y reconteo_nota. Resumen y asignación incluyen el número de reconteos.

Las escrituras bloquean jornada, asignación y partida, en ese orden, dentro de transacciones. La versión impide que una captura antigua sobrescriba una corrección o una orden de reconteo. La exportación usa una fotografía consistente de las filas aprobadas.

## Instalación y validación

Ejecutar `npm run migrate` antes de servir la interfaz nueva; el arranque del servidor también ejecuta las migraciones pendientes. La migración 008 crea las tablas del módulo y la 009 añade las marcas de reconteo y sus datos históricos sin cambiar las cantidades existentes. El comando de migración crea respaldo y comprueba que el catálogo permanezca intacto. Compilar con `npm --prefix frontend run build` y reiniciar el servicio local.

Validación del 27 de octubre de 2026: pruebas de backend, interfaz y exportación aprobadas; integración MySQL aislada de correcciones, invalidación de aprobaciones, reconteo individual/completo, deshacer, reapertura y Excel con ceros/decimales. Chromium verifica pantallas de 320/390/768/1440 px, modo oscuro, guardado automático, errores con reintento y ausencia de borradores persistentes. No se probó un dispositivo Android físico.
