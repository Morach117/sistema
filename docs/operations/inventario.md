# Inventario físico por letras

El módulo Node usa las cuentas existentes y una fotografía de `cat_productos` al crear cada jornada. Una letra es la inicial de `TRIM(descripcion)` en mayúsculas; los productos sin descripción se agrupan en `#`. Las cantidades físicas no modifican el catálogo. Los empleados necesitan el permiso `inventario` en Gestión Usuarios y volver a iniciar sesión si se acaba de otorgar.

## Uso

1. En **Gestión Usuarios**, habilitar **Inventario físico** para cada empleado que contará. Pedirle que vuelva a iniciar sesión.
2. Abrir **Inventario físico → Nueva jornada**, nombrarla y crearla. Se incorporan todos los productos actuales del catálogo.
3. En **Asignar letras**, seleccionar responsable, marcar letras y pulsar **Asignar letras seleccionadas**.
4. El empleado entra desde su teléfono, abre una letra, captura **Cantidad real** y pulsa **Guardar conteo** por producto. **Descartar cambio** restaura una captura sin guardar; **Deshacer último guardado** revierte la última captura confirmada mientras sigue abierta la vista de la letra.
5. Con todos los productos contados, pulsar **Enviar a revisión**. El administrador entra a **Revisión**, compara las cantidades y aprueba o devuelve con indicaciones.
6. Cerrar la jornada cuando todas las letras estén aprobadas. La revisión registra los resultados físicos sin actualizar automáticamente SICAR ni `cat_productos`.

## Flujo y criterios

1. El administrador crea una jornada con nombre, asigna una o varias letras a empleados activos y consulta progreso.
2. Cada empleado ve únicamente sus letras y productos, busca por descripción, clave o código, guarda cantidad real (incluido cero, hasta dos decimales) y observaciones. Una cantidad vacía sigue pendiente. Las existencias esperadas sólo son visibles al administrador.
3. Guardar confirma la respuesta del servidor, conserva la entrada ante errores y permite deshacer el último cambio confirmado sin pisar versiones más recientes. El conteo requiere conexión con el servidor local; no anuncia guardados sin respuesta.
4. Sólo se envían letras completas. Al enviarlas quedan bloqueadas para el empleado. El administrador compara contra la existencia al iniciar la jornada y aprueba o devuelve con una nota obligatoria para corregir; devolver conserva el conteo anterior.
5. Reasignar una letra pendiente conserva sus conteos y revoca el acceso al anterior empleado. Letras enviadas o aprobadas deben devolverse antes de reasignar. Una jornada sólo cierra con todas sus letras asignadas y aprobadas; después permanece de consulta.
6. API valida propiedad, rol, cantidades y versión; las transacciones bloquean jornada/asignación/partida para evitar cruces de edición, envío y revisión. Diseño con tarjetas adaptables, controles táctiles de 44px o mayores y teclado decimal en Android.

## Contrato HTTP

Base `/api/inventario`. Respuestas `{ success: true, data: ... }`. Errores públicos con `error` y estado 400/403/404/409/422.

- `GET /`: `data: [{ id, nombre, estado, creado_en, total, contados }]`, sólo jornadas con asignación propia para empleados.
- `POST / { nombre }`: administrador, crea fotografía del catálogo y devuelve `{ id }`.
- `GET /:id/resumen`: `{ inventario: { id, nombre, estado }, letras: [{ letra, total, contados, diferencias, asignacion_id, usuario_id, empleado, estado, nota_revision }], empleados: [{ id, nombre, usuario }] }`. Empleado recibe sólo letras propias, sin empleados ni diferencias.
- `POST /:id/asignaciones { usuarioId, letras }`: administrador, `{ asignadas }`. Empleados elegibles ya cuentan con permiso `inventario`.
- `GET /asignaciones/:id/productos?search=&estado=todos|pendientes|contados|diferencias&limit=25&offset=0`: `{ asignacion: { id, inventario_id, inventario_nombre, inventario_estado, letra, usuario_id, empleado, estado, nota_revision, total, contados }, productos: [{ id, clave_sicar, codigo_barras, descripcion, cantidad, observacion, version, existencia, diferencia }], total }`. Existencia/diferencia sólo para admin; filtro diferencias sólo admin.
- `PUT /partidas/:id { cantidad, observacion, version }`: dueño de letra pendiente, `{ id, cantidad, observacion, version, movimientoId }`. Cantidad finita 0..99999999.99, máximo dos decimales. Versión entera >=0.
- `POST /movimientos/:id/deshacer`: autor de último guardado todavía vigente en letra pendiente; devuelve `{ id, cantidad, observacion, version }`. Historial conserva antes/después y autor.
- `POST /asignaciones/:id/enviar`: dueño, exige todos contados; estado `en_revision`.
- `POST /asignaciones/:id/revisar { accion: aprobar|devolver, nota }`: admin; aprobar sólo `en_revision`; devolver desde `en_revision` o `aprobada`, nota obligatoria; estado `pendiente`.
- `POST /:id/cerrar`: admin, todas letras asignadas y aprobadas; estado `cerrado`.

## Datos

- `inventarios`: id BIGINT UNSIGNED autoincremental, nombre VARCHAR(120), estado VARCHAR(20) default abierto, creado_por BIGINT UNSIGNED, creado_en DATETIME(3), cerrado_en DATETIME(3) nullable.
- `inventario_asignaciones`: id BIGINT UNSIGNED, inventario_id BIGINT UNSIGNED, letra VARCHAR(4), usuario_id BIGINT UNSIGNED, estado VARCHAR(20) default pendiente, nota_revision VARCHAR(1000) nullable, enviado_en/revisado_en DATETIME(3) nullable, revisado_por BIGINT UNSIGNED nullable. Única (inventario_id, letra).
- `inventario_partidas`: id BIGINT UNSIGNED, inventario_id BIGINT UNSIGNED, letra VARCHAR(4), clave_sicar VARCHAR(100), codigo_barras VARCHAR(100) nullable, descripcion TEXT, existencia DECIMAL(10,2), cantidad DECIMAL(10,2) nullable, observacion VARCHAR(1000) default '', version INT UNSIGNED default 0, contado_por BIGINT UNSIGNED nullable, contado_en DATETIME(3) nullable. Única (inventario_id, clave_sicar).
- `inventario_movimientos`: id BIGINT UNSIGNED, partida_id BIGINT UNSIGNED, usuario_id BIGINT UNSIGNED, cantidad_anterior/nueva DECIMAL(10,2) nullable, observacion_anterior/nueva VARCHAR(1000), version_despues INT UNSIGNED, deshecho TINYINT default 0, creado_en DATETIME(3).

## Instalación y comprobación

Aplicar las migraciones con `npm run migrate` (el arranque también ejecuta las migraciones pendientes). Compilar la interfaz con `npm --prefix frontend run build`. En Android abrir la dirección del servidor en la red local, iniciar sesión con la cuenta del empleado y entrar en Inventario físico.

Verificar asignación, guardado de cero y decimales, rechazo de cantidades inválidas, acceso a letras ajenas, deshacer frente a edición concurrente, envío incompleto, devolución, aprobación y cierre. Revisar vistas a 320, 390, 768 y 1440px.

Comprobación del 27 de octubre de 2026: migración 008 aplicada con respaldo previo y validación de catálogo intacto; servicio local reiniciado y `/health` listo. Pruebas de backend (529, más las 10 del empaquetado/compilación), interfaz (253), compatibilidad CSS (3) y compilación aprobadas. La compilación del primer pase se inició antes de terminar los archivos nuevos y se repitió correctamente al concluirlos. MySQL aislado verificó también guardados concurrentes, deshacer/envío, revisión, cierre y catálogo intacto; la base temporal se eliminó. Chromium comprobó 320/390/768/1440px y modo oscuro, sin desbordamiento horizontal ni errores JavaScript, incluido fallo de guardado con borrador conservado. No se probó en un teléfono Android físico.
