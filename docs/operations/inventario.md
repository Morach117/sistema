# Inventario físico por letras

El módulo utiliza las cuentas existentes y crea una copia de los productos de `cat_productos` al abrir cada jornada. La letra es la inicial de la descripción, sin espacios iniciales y en mayúsculas; las descripciones vacías se agrupan en `#`. Los conteos físicos permanecen separados de las existencias del catálogo. Mientras la jornada siga abierta, la existencia de referencia («Sistema») que ve el administrador se actualiza automáticamente con el catálogo vigente cada vez que se importa un nuevo Excel SICAR; al cerrar la jornada se congela ese último valor.

## Preparar el trabajo

1. En **Gestión Usuarios**, habilitar **Inventario físico** a cada empleado y pedirle que vuelva a iniciar sesión.
2. Abrir **Inventario físico → Nueva jornada** y escribir su nombre. Se incorporan los productos actuales del catálogo.
3. En **Asignar letras**, elegir al responsable y las letras. Reasignar una letra pendiente conserva sus cantidades y revoca el acceso al responsable anterior. Las letras enviadas o aprobadas deben devolverse antes de reasignarlas.
4. En **Fotografías**, activar el permiso sólo a quienes deban tomar imágenes. Tener acceso al inventario no concede este permiso. El administrador puede subir y consultar fotografías.

## Espacio del empleado

La entrada muestra el avance de toda la jornada y los productos asignados al empleado en una sola lista. Los reconteos aparecen primero, seguidos de los productos por contar y los guardados. Para trabajar sin conexión, abrir la jornada con red hasta que carguen los productos. Después se puede buscar en la lista guardada en ese dispositivo.

- Escribir la **Cantidad real**. Si no hay piezas, escribir **0**. Se aceptan dos decimales.
- La cantidad se guarda automáticamente en el servidor al dejar de escribir, salir del campo o pulsar Enter. **Guardado en este dispositivo** indica que el conteo se enviará cuando vuelva la conexión. **Guardado** confirma que ya llegó al servidor.
- Los productos confirmados pasan al final. Usar **Modificar cantidad** para corregirlos mientras estén en conteo. El conteo del empleado es completamente a ciegas: no muestra la existencia del sistema ni indica si la cantidad coincide o difiere.
- **Agregar nota** añade una observación. **Deshacer último guardado** revierte el último cambio confirmado si nadie lo modificó después. **Descartar cambio** elimina una captura pendiente, por lo que debe usarse sólo si realmente se quiere perder esa corrección.
- **Volver a contar** muestra los productos con reconteo y la instrucción para repetir el conteo. El nuevo conteo conserva el historial anterior.
- **Enviar a revisión** entrega las asignaciones con todos sus productos guardados. El empleado puede consultar las cantidades enviadas y modificarlas cuando el administrador devuelva la asignación.

### Respaldo y conexión

Las cantidades pendientes se conservan en un diario de `localStorage`, separado por usuario y asignación. Las listas ya consultadas se guardan en IndexedDB. Recargar la página conserva esos pendientes. No borrar los datos del navegador ni utilizar un modo privado si se requiere este respaldo. Los datos de un dispositivo no aparecen automáticamente en otro hasta sincronizarlos.

Cada envío lleva un `operacionId` estable. Si el servidor guardó el cambio pero se perdió la respuesta, repetir el envío devuelve la confirmación original y no vuelve a contar. La versión impide que una captura antigua sobrescriba una corrección o un reconteo. Los conflictos, permisos revocados o sesión vencida se muestran y conservan el pendiente; requieren actualizar, resolver el conflicto o iniciar sesión con la cuenta correspondiente. No se reemplaza automáticamente una cantidad que alguien más corrigió.

Si el almacenamiento local está lleno o bloqueado, la interfaz lo informa y deja de prometer un respaldo local. En ese caso debe confirmarse el guardado en el servidor antes de salir. La sincronización requiere mantener o volver a abrir el módulo; no se ejecuta con el navegador cerrado.

La versión compilada prepara los archivos de la aplicación mediante `inventory-sw.js` cuando el navegador admite service workers. Abrir nuevamente la pantalla completa sin red requiere HTTPS o localhost y una preparación previa. En teléfonos conectados mediante una dirección HTTP de la red local siguen funcionando los borradores mientras la pantalla permanezca abierta, pero el navegador puede impedir reabrir la aplicación sin red. El service worker almacena archivos estáticos; las respuestas autenticadas de la API no se guardan en su caché compartida.

## Fotografías de productos

El botón **Tomar fotografía** aparece a las cuentas autorizadas y abre la cámara directamente (mediante `getUserMedia` en contexto seguro o captura nativa `capture="environment"` en HTTP de red local), sin abrir la galería del dispositivo. Se admiten **JPG, PNG y WebP, hasta 5 MiB**. El servidor comprueba el tipo y la firma del archivo; no acepta SVG ni archivos que sólo cambien de extensión.

La foto tomada se mantiene únicamente en memoria temporal para vista previa y se sube directamente al servidor al pulsar **Subir fotografía**, sin guardar copias en la galería ni en IndexedDB/almacenamiento local del dispositivo. Si el dispositivo ya tenía fotografías pendientes en IndexedDB de versiones anteriores, se limpian automáticamente al abrir el módulo. Revocar el permiso tiene efecto en el servidor en el siguiente intento, sin esperar a renovar la sesión.

Las imágenes se relacionan por **clave SICAR**, por lo que se conservan entre jornadas. La galería administrativa muestra la más reciente de cada producto, permite buscar y descargar cada imagen. Se conserva el historial de cargas. Las imágenes se guardan como binarios en MySQL; los archivos de más de 512 KiB se dividen en partes de hasta 256 KiB para funcionar con el límite habitual de paquetes de XAMPP sin cambiar su configuración. Se reconstruyen y comprueban antes de descargarse, conservando el original. Los respaldos completos incluyen `inventario_fotografias` e `inventario_fotografia_partes`. No se publican rutas públicas de archivos. Cada lectura requiere una sesión autorizada; el empleado sólo consulta fotografías de productos que tiene asignados.

Este módulo prepara las imágenes para un catálogo posterior. La tienda en línea y la publicación pública de las fotografías quedan fuera de este cambio.

## Espacio del administrador

**Resumen** muestra el avance global y por responsable. **Asignar letras** distribuye el trabajo. **Revisión** muestra cuántos productos contó cada persona, la primera cantidad y el resultado actual. Resalta tanto las diferencias como los reconteos pendientes. **Fotografías** concentra permisos e imágenes. **Descargas** ofrece el lote nuevo y el inventario aprobado acumulado.

**Validar conteo** confirma la cantidad vigente de un producto y lo suma de inmediato a **Descargas**, incluso si la letra sigue en conteo. El botón de aprobar letra también permite validar en conjunto cuando el conteo está completo.

El administrador puede corregir cantidades mientras la jornada esté abierta, incluso si la letra está enviada o aprobada. Cada corrección registra autor y valor anterior. Corregir una letra aprobada la devuelve a **En revisión**, y debe aprobarse de nuevo.

**Mandar a reconteo** solicita volver a contar un producto con una confirmación. **Mandar letra a reconteo** solicita todos sus productos y pide un motivo. Ambas acciones conservan los valores anteriores en movimientos, vacían las cantidades afectadas, incrementan la versión y devuelven la letra al empleado. Guardar el nuevo conteo elimina la marca pendiente. Deshacerlo restaura la solicitud de reconteo.

**Completar productos en cero**, en **Revisión**, confirma en conjunto los conteos vigentes de cero de la jornada. Los productos confirmados quedan aprobados individualmente y pueden entrar en la descarga. Si se cambia la cantidad o se pide un reconteo, se requiere una nueva confirmación.

En **Productos en cero**, el administrador puede eliminar un producto del catálogo local previa confirmación. Para habilitar la eliminación, su conteo debe estar confirmado en la jornada más reciente que lo incluye, su existencia actual en el catálogo debe ser cero y debe estar libre de registros y movimientos de Bodega. La eliminación figura en los movimientos de inventario y conserva la partida y sus conteos.

La jornada se puede cerrar cuando todos los productos están asignados, contados y validados. **Reabrir jornada** conserva los resultados anteriores y permite corregir o recontar.

## Descargar avances

Las descargas incluyen exclusivamente cantidades aprobadas, tanto durante el avance como después del cierre:

- **Lote nuevo:** incluye versiones aprobadas que aún no se han exportado. Al generar la descarga se marcan esas versiones como exportadas. Si se perdió el archivo, se puede recuperar desde el acumulado. Una corrección posterior aprobada vuelve a aparecer como nueva.
- **Inventario total:** incluye todos los productos actualmente aprobados. Puede descargarse nuevamente y no cambia sus estados.

Corregir o mandar un producto a reconteo retira su cantidad de ambas descargas hasta que se valide de nuevo. Si la letra se había aprobado en conjunto, sus cantidades vuelven a revisión. Los demás productos que ya se validaron individualmente siguen disponibles para descargar.

Los archivos son XLSX reales, compatibles con el flujo SICAR existente:

- **Inventario Completo:** `Codigo` y `Existencia`. Se utiliza el código de barras o, si falta, la clave SICAR. La existencia es el conteo físico aprobado.
- **Codigos con 0 Inicial:** aparece cuando hay códigos que empiezan con cero.
- **Detalle:** clave SICAR, código, descripción, letra, referencia, conteo físico, diferencia, empleado y observación.

Los códigos se conservan como texto, incluyendo ceros iniciales; las cantidades son números, incluyendo cero y decimales. Los textos del catálogo y las observaciones no se interpretan como fórmulas.

## API

Base `/api/inventario`; JSON `{ success: true, data }`, salvo descargas e imágenes binarias. Los empleados requieren `inventario` y sólo acceden a sus asignaciones. La identidad del autor siempre se toma de la sesión autenticada.

| Método y ruta | Función |
| --- | --- |
| `GET /` | Jornadas visibles |
| `POST / { nombre }` | Crear jornada; administrador |
| `GET /:id/resumen` | Letras, responsables, progreso, reconteos, permiso de fotos y `exportacion: { nuevos, total }` para administrador |
| `GET /:id/revision` | Productos contados por usuario, primera cantidad e historial. Administrador |
| `POST /:id/completar-ceros` | Confirmar todos los conteos actuales en cero de la jornada. Administrador |
| `GET /:id/productos-en-cero` | Productos con conteo en cero y estado de eliminación. Administrador |
| `DELETE /:id/productos-en-cero/:partidaId` | Eliminar del catálogo local tras comprobar el conteo y la existencia actual. Administrador |
| `POST /:id/asignaciones { usuarioId, letras }` | Asignar letras pendientes; administrador |
| `GET /asignaciones/:id/productos` | Productos paginados; `search`, `estado`, `limit`, `offset`; incluye `puede_subir_fotos` y `foto` por producto |
| `PUT /partidas/:id { cantidad, observacion, version, operacionId? }` | Conteo con control de versión e idempotencia |
| `POST /movimientos/:id/deshacer` | Deshacer cambio propio vigente |
| `POST /partidas/:id/validar { version }` | Validar el conteo vigente de un producto para Excel. Administrador |
| `POST /partidas/:id/reconteo { version, nota? }` | Reconteo individual con motivo opcional. Administrador |
| `POST /asignaciones/:id/enviar` | Enviar letra completa |
| `POST /asignaciones/:id/revisar { accion, nota }` | Aprobar, devolver o reconteo; administrador |
| `POST /:id/cerrar` | Cerrar jornada completa; administrador |
| `POST /:id/reabrir` | Reabrir jornada cerrada; administrador |
| `GET /:id/exportar?tipo=nuevo` o `?tipo=total` | XLSX aprobado; administrador; predeterminado `total` |
| `GET /permisos-fotografias` | Empleados y permiso `puede_subir_fotos`; administrador |
| `PUT /permisos-fotografias/:usuarioId { permitido }` | Permiso booleano; administrador |
| `POST /partidas/:id/fotografia` | Multipart `fotografia`, `operacionId?`; cuenta autorizada |
| `GET /fotografias?search=&limit=&offset=` | Galería más reciente por clave SICAR; administrador |
| `GET /fotografias/:id/archivo` | Imagen binaria; requiere `Authorization` y acceso al producto |

`operacionId` es un UUID; debe conservarse para reintentar exactamente el mismo cambio. Reutilizarlo con otro producto o contenido produce HTTP 409. El conteo devuelve `id`, `cantidad`, `observacion`, `version`, `movimientoId` y datos de reconteo. La fotografía devuelve `{ id, clave_sicar, foto: { id, mime, bytes, creado_en, url } }`; el cliente obtiene su `url` mediante una petición autenticada y crea una URL local de Blob para mostrarla.

Los filtros son `todos`, `pendientes`, `contados`, `reconteo` y `diferencias` (administrador). Las escrituras bloquean jornada, asignación y partida dentro de una transacción. El resultado de cada operación de conteo se guarda en la misma transacción que su cantidad e historial. El lote nuevo bloquea la jornada mientras selecciona y marca las versiones exportadas.

## Instalación y validación

Ejecutar `npm run migrate` antes de servir la interfaz nueva. El arranque también ejecuta las migraciones pendientes. La migración 008 crea las tablas de inventario. La 009 agrega reconteos. La 010 agrega operaciones idempotentes, permisos de fotografías, imágenes binarias y la versión exportada. La 011 identifica quién completó cada conteo en cero. La 012 identifica quién validó individualmente cada producto. El comando de migración genera respaldo y comprueba que el catálogo permanezca intacto.

Compilar con `npm --prefix frontend run build` y reiniciar el servicio local. Para pruebas se utiliza una base temporal aislada; no habilitar permisos ni crear jornadas de prueba en la base operativa.

Validación del 9 de noviembre de 2026: pruebas automatizadas de permisos, tipos/tamaños de archivo, versiones, cuota local agotada y repetición idempotente; MySQL temporal con envíos concurrentes, revocación inmediata, lecturas privadas, exportación parcial/acumulada y fotografía original de 2 MiB guardada en partes bajo el límite real de MySQL de 1 MiB. `cat_productos` permaneció intacto.

Chrome real verificó pérdida de conexión, recarga con cantidades pendientes, sincronización de conteos y fotografías, asignación, aprobación, descarga parcial, galería y revocación de permisos. Sin errores de ejecución ni desbordamiento horizontal a 320, 390, 768, 1024 y 1440 px; se revisaron tema claro y oscuro. Falta la prueba en un Android/iPhone físico del personal. La recarga completa sin red en teléfonos requiere HTTPS por las [restricciones del navegador para service workers](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API); el conteo en una página ya abierta conserva su respaldo local también en HTTP de la red interna.
