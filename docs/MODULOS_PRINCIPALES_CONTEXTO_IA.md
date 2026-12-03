# Sistema de papelería: módulos principales y uso de sus datos

**Documento de contexto para otra IA.** Fecha de referencia de la sesión: **30 de noviembre de 2026**. Describe el código presente en el espacio de trabajo y una consulta de solo lectura de la base local `importador_papeleria`. Las cifras son una fotografía de esta revisión y pueden cambiar con la operación.

## 1. Propósito y alcance

Este sistema apoya la operación de una papelería: identifica productos y presentaciones al escanear, prepara movimientos para SICAR, coordina conteos físicos, controla existencias de Bodega, revisa mercancía de proveedores, comunica aumentos de precio entre sucursales y conserva clientes con sus compras.

Este documento explica seis módulos: **Captura Inteligente**, **Inventario físico**, **Bodega**, **Avisos de Precios**, **Recepción (Activos) / Recepciones activas** y **Clientes**. Incluye qué recibe cada uno, qué datos consulta, cómo los interpreta, qué guarda, sus permisos, sus resultados y sus relaciones. Los ejemplos identificados como ficticios explican las reglas; las cifras identificadas como verificadas proceden de la base local.

### Aclaraciones esenciales para la IA lectora

- **SICAR es el sistema externo de referencia.** Esta aplicación conserva un catálogo local y produce archivos para importarlos en SICAR; generar o descargar un archivo no demuestra que ya se haya importado allí.
- **Catálogo, Bodega y conteo físico son conjuntos de datos diferentes.** Sus campos de existencia representan contextos distintos. No deben sumarse ni sustituirse automáticamente.
- **Captura Inteligente se basa en reglas y configuraciones recordadas.** En el flujo revisado no se invoca un modelo de inteligencia artificial.
- **«Recepción (Activos)» es la etiqueta de navegación de las recepciones de mercancía en trabajo.** No implementa un registro de activos fijos, depreciación ni resguardos patrimoniales.
- **Las compras de Clientes son registros de tickets e importes.** No son líneas de productos que descuenten existencias automáticamente.
- **Confirmar un aviso de precio registra una acción de la sucursal.** No cambia por sí solo el precio del catálogo local ni de SICAR.
- **Las capacidades implementadas y su uso observado se documentan por separado.** Una tabla vacía significa que no se observaron registros, no que la capacidad no exista.

## Contenido

- [Arquitectura y vocabulario](#2-arquitectura-y-vocabulario-común)
- [Captura Inteligente](#3-captura-inteligente)
- [Inventario físico](#4-inventario-físico)
- [Bodega](#5-bodega)
- [Avisos de Precios](#6-avisos-de-precios)
- [Recepción de mercancía](#7-recepción-activos--recepciones-activas)
- [Clientes](#8-clientes)
- [Cómo se conectan](#9-cómo-se-conectan-los-seis-módulos)
- [Interpretación de los datos](#10-cómo-interpretar-los-registros-de-esta-instalación)
- [Guía para otra IA](#11-guía-de-uso-para-otra-ia)
- [Fuentes y método](#12-fuentes-método-y-límites-de-verificación)

## 2. Arquitectura y vocabulario común

### 2.1 Componentes y acceso

La interfaz está hecha en React. Se comunica con una API Express/Node.js mediante solicitudes autenticadas; la API consulta MySQL/MariaDB a través de un pool. El cliente API adjunta el token de sesión como `Authorization: Bearer ...`. El servidor valida la autenticación, los permisos y, cuando corresponde, restricciones adicionales de rol, propietario, estado y versión.

Hay perfiles `admin` y `empleado`. El administrador tiene acceso general; el empleado necesita permisos por módulo y puede tener acciones limitadas dentro de ese módulo. El middleware general acepta acciones `read` y `write`, pero su comprobación común se basa en el permiso del módulo: las diferencias finas las imponen las rutas y servicios. No debe interpretarse la presencia de `action: 'write'` como prueba de un permiso de escritura independiente almacenado por usuario.

En la base consultada hay **1 administrador activo y 4 empleados activos**. Eso no indica que los cuatro empleados tengan acceso a todos los módulos.

| Módulo | Pantalla | Base de la API | Permiso principal |
|---|---|---|---|
| Captura Inteligente | `/captura` | `/api/captura` | `captura`; algunas acciones administrativas usan `auditoria` |
| Inventario físico | `/inventario/:section?` | `/api/inventario` | `inventario`, con asignaciones y restricciones adicionales |
| Bodega / Inventario | `/bodega` | `/api/bodega` | `bodega` |
| Avisos de Precios | `/avisos-precios` | `/api/avisos-precios` | Reutiliza `recepciones` |
| Recepción (Activos) | `/recepciones` | `/api/recepciones` | `recepciones` |
| Clientes | `/clientes` | `/api/clientes` | `clientes` |
| Configuración y enlace de Clientes | `/clientes-configuracion` | `/api/clientes-sync` | Configuración reservada a administrador; el protocolo entre nodos usa su propia identidad |

El Historial de Recepciones usa una pantalla y un permiso separados: `/historial-recepciones` y `historial-recepciones`. Se explica como extensión del flujo de Recepciones.

### 2.2 Catálogo compartido y claves

`cat_productos` es la referencia local compartida de productos. Sus campos principales son:

| Campo | Qué representa y cómo se usa |
|---|---|
| `clave_sicar` | Identificador del producto; es texto y puede contener ceros iniciales. Vincula catálogo, capturas, Bodega, partidas de inventario y mercancía recibida. |
| `codigo_barras` | Código usado en búsquedas y escaneo. Puede coincidir con la clave, pero no se debe asumir que ambos conceptos siempre son iguales. |
| `descripcion` | Nombre visible del producto y base para agrupación por inicial en Inventario. |
| `precio_compra`, `precio_venta` | Costos y precios de referencia para comparaciones; no equivalen necesariamente al valor recién capturado en una recepción o aviso. |
| `existencia` | Existencia de la copia local del catálogo, distinta del stock de Bodega y del conteo físico. |
| `fecha_actualizacion` | Metadato almacenado en la fila; no acredita que haya una consulta en vivo a SICAR. |

El Catálogo Maestro permite importar un reporte Excel de SICAR. Detecta columnas por sus encabezados, interpreta números y realiza altas/actualizaciones por `clave_sicar`. El importador actual asigna inicialmente la clave al código de barras y conserva un código existente que no esté vacío. Actualiza descripción, costos, precio y existencia de los productos del archivo; no borra las claves ausentes del reporte. Esta importación es una vía explícita para refrescar la referencia local, fuera de los seis flujos principales.

**Datos verificados del catálogo:** 5,709 productos; 2,979 con existencia positiva, 2,414 en cero y 316 negativa. Todos tienen un código de barras no vacío. Estos son valores registrados, no una comprobación física ni una lectura actual de SICAR.

Ejemplos reales de la copia local, sin datos de clientes ni usuarios:

| Clave | Descripción | Compra | Venta | Existencia local |
|---|---|---:|---:|---:|
| `000000030069` | Palito De Madera 1/2 Kg | 28.72 | 35.00 | 8 |
| `000435570444` | Papel Fotografico Ultrawhite C/25 Pzas | 0.00 | 266.00 | 5 |
| `010343885295` | Tinta Negro N.T664120 P/Impresora Epson | 189.87 | 228.00 | 4 |

Conservar las claves como cadenas es indispensable para no perder sus ceros iniciales. Un costo registrado en cero no permite deducir que el producto sea gratuito o que ese sea su costo real vigente.

### 2.3 Glosario operativo

| Término | Significado dentro de esta aplicación |
|---|---|
| Bulto / caja / presentación | Cantidad física capturada que se convierte mediante un factor a unidades del producto. Su significado concreto depende del módulo. |
| Factor | Unidades por presentación. Captura usa `configuracion_cajas` y `producto_variantes`; Recepciones aprende el empaque del proveedor en `rel_codigos_proveedor`. Son configuraciones distintas: no hay una equivalencia universal y Bodega no aplica factores de variantes. |
| Existencia | Campo contextual: referencia de catálogo, existencia de Bodega o cantidad suelta/anotada según la pantalla. Consultar la explicación del módulo antes de operar con él. |
| Jornada | Sesión de Inventario físico con una instantánea de productos, asignaciones, conteos y revisión. |
| Partida | Una línea de mercancía de una recepción o una fila de producto en una jornada; son tablas y ciclos de vida diferentes. |
| Remisión / factura | Documento de proveedor que agrupa las líneas revisadas en Recepciones. |
| Memoria | Relación persistida que permite reutilizar una identificación o presentación en una captura futura. |
| Exportado | Marca de que la aplicación preparó/registró una exportación; no confirma la aplicación del archivo en un sistema externo. |
| Central / sucursal | Roles de nodos del protocolo de sincronización, distintos de los perfiles de personas `admin` y `empleado`. |
| Offline | Su alcance depende del módulo: Clientes sigue funcionando con su servidor y base locales aunque falte la central; Inventario también incorpora caché y pendientes en el navegador preparado. |

### 2.4 Fotografía de los datos consultados

| Área | Datos registrados durante la revisión |
|---|---|
| Catálogo compartido | 5,709 productos. |
| Captura | 609 configuraciones de códigos/cajas y 1 variante activa; 2,345 capturas históricas; 13 registros de descarga. |
| Inventario físico | 1 jornada abierta; 5,709 partidas; 1 asignación; 2 movimientos; ninguna fotografía. |
| Bodega | 51 productos almacenados y 55 movimientos. |
| Recepciones | 106 remisiones, 2,280 partidas y 1,368 relaciones aprendidas de proveedor. |
| Avisos de Precios | 7 avisos y 21 registros de destino/confirmación. |
| Clientes | 79 clientes, 127 compras y 229 operaciones de sincronización; ningún conflicto registrado. |

Las tablas de auditoría conservan además 5,603 cambios de Recepciones, 53 entradas de bitácora de Clientes y registros generales de auditoría. Los conteos de bitácoras, exportaciones y operaciones no equivalen a entidades únicas ni a ventas adicionales.

### 2.5 Mapa del flujo

```mermaid
flowchart TD
    S["SICAR: reporte de catálogo"] -->|"Importación explícita de Excel"| C["cat_productos: referencia local"]
    C --> CA["Captura Inteligente"]
    MC["configuracion_cajas: códigos y factores"] --> CA
    CA --> HC["historial_rapido"]
    HC --> EC["Archivo de ajuste para importar en SICAR"]
    C --> I["Inventario: instantánea y conteo"]
    I --> EI["Archivo de conteos validados"]
    C --> B["Bodega: stock y ubicación propios"]
    C --> R["Recepciones: mercancía de proveedor"]
    P["CSV, XML o captura manual"] --> R
    R --> M["Memoria de códigos de proveedor"]
    M --> CA
    R --> ER["Archivo de recepción para SICAR"]
    R -->|"Acción explícita de anunciar aumento"| A["Avisos de Precios"]
    CL["Clientes y compras locales"] --> SY["Enlace y sincronización de nodos"]
    A --> SY
    SY --> N["Central y sucursales vinculadas"]
```

Las flechas hacia archivos representan una preparación de datos. La posterior importación en SICAR es una operación externa a esta aplicación.

## 3. Captura Inteligente

### Qué resuelve

Captura Inteligente permite registrar rápidamente cajas, paquetes y piezas sueltas, vincular el código de un empaque con la clave SICAR de la pieza que contiene y registrar productos destinados al consumo interno. El resultado inmediato es un historial de capturas que después se revisa y exporta desde Auditoría de Captura.

La palabra «inteligente» describe la reutilización de vínculos y factores guardados. En este flujo no se encontró un modelo de IA, OCR ni servicio de inferencia: la identificación se realiza mediante consultas y reglas deterministas.

### Cómo funciona para el usuario

1. El operador escribe o escanea un código y pulsa Enter. La pantalla pasa de espera a búsqueda y después a captura.
2. El backend identifica el código con esta prioridad estricta:
   1. `configuracion_cajas`: vínculo activo aprendido entre código del empaque, clave de pieza, factor y modo preferido.
   2. `cat_productos`: coincidencia por `clave_sicar` o `codigo_barras`.
   3. `rel_codigos_proveedor`: relación antigua de código de proveedor con producto del catálogo.
   4. Si no existe coincidencia, devuelve `NUEVO_DESCONOCIDO`, factor 1 y la descripción «PRODUCTO NUEVO (SIN REGISTRO)».
3. Para un producto identificado, consulta las variantes activas de su clave. Si hay variantes, presenta el empaque o pieza original y las presentaciones alternativas para que el operador elija.
4. Un empaque conocido recupera su factor. Para un código sin vínculo, el operador puede escanear la pieza contenida y elegir cuántas piezas tiene cada bulto, o indicar que se trata de una pieza individual. La pieza elegida para vincular debe ser reconocida; no se acepta como vínculo una pieza desconocida.
5. Introduce factor, bultos y existencia suelta. La navegación con Enter avanza entre estos campos. Escape reinicia la captura cuando no hay un diálogo abierto.
6. Guarda el registro, actualiza el historial visible y vuelve al escáner. El historial de la pantalla contiene hasta 50 registros activos del día, ordenados del más reciente al más antiguo, con nombre del capturista. La consulta no se limita al usuario actual.

### Datos que lee y cómo los aprovecha

| Tabla | Datos relevantes | Uso efectivo |
|---|---|---|
| `configuracion_cajas` | `codigo_barras`, `clave_sicar`, `cantidad_unidades`, `descripcion`, `estado`, `modo_preferido` | Memoria persistente del empaque. Solo busca vínculos `ACTIVO`; recupera factor y modo `VENTA`/`CONSUMO`. Para el nombre visible intenta usar la descripción actual del catálogo. |
| `cat_productos` | `clave_sicar`, `codigo_barras`, `descripcion` | Identifica piezas y da una denominación reconocible al empaque o a una corrección. |
| `rel_codigos_proveedor` | `codigo_proveedor`, `clave_sicar` | Compatibilidad con identificaciones históricas de proveedores, utilizada después de las dos fuentes anteriores. |
| `producto_variantes` | `id`, `clave_sicar`, `nombre`, `factor`, `estado` | Ofrece distintas presentaciones del mismo producto; no crea una clave de producto distinta por cada variante. |
| `historial_rapido` | `usuario_id`, `codigo`, `clave_sicar`, `factor`, `cantidad_bultos`, `existencia`, `total_unidades`, `tipo_uso`, `descripcion_cache`, `estatus`, `exportado`, `fecha` | Conserva cada captura con su equivalencia y descripción de ese momento; alimenta el historial y la auditoría/exportación. |
| `usuarios` | Identificador y nombre/usuario | Atribuye capturas y descargas a sus responsables. |
| `logs_sistema`, `logs_auditoria` | Acción, usuario, detalle y fecha | Registra vínculos, variantes, correcciones, capturas y descargas. |
| `historial_descargas_captura` | Usuario, fecha capturada, tipo, cantidad, archivo y fecha de descarga | Trazabilidad de los archivos generados para SICAR o de respaldo. |

El listado de factores conocidos devuelve los factores distintos y mayores que 1 de los vínculos activos del producto. Las variantes activas se consultan por clave SICAR y pueden añadirse o eliminarse desde la captura.

### Cálculos y escrituras

La fórmula que guarda el backend es:

```text
total_unidades = cantidad_bultos × factor + existencia_suelta
```

El registro conserva tanto las cantidades originales como el total. `existencia` en esta tabla significa la cantidad suelta introducida en la captura, no una lectura automática de existencias actuales en SICAR.

Cuando se crea un vínculo nuevo, `/guardar` comprueba si el código ya está en `configuracion_cajas`; si no existe, inserta código, clave, factor, descripción, estado activo y modo preferido. Si el código ya existe, esta rama no sustituye su vínculo. Una captura normal actualiza el modo preferido del código que ya estaba vinculado. En ambos casos inserta una fila nueva en `historial_rapido` con `estatus=1`.

El modo de consumo interno hace que la interfaz envíe factor 1, bultos 0 y la cantidad consumida en `existencia`; guarda `tipo_uso='CONSUMO'`. El modo `VENTA` identifica el tratamiento operativo de la captura, no una venta registrada en caja ni una compra de un cliente.

### Corrección, descarte y permisos

Se requiere autenticación. Administradores y empleados con permiso de módulo `captura` pueden identificar, guardar, gestionar variantes y revincular un empaque. La autorización base es por módulo; el atributo `action` no constituye por sí mismo un permiso separado de lectura y escritura.

El descarte es lógico: cambia `historial_rapido.estatus` a 0. Un administrador puede descartar cualquier registro; otro usuario únicamente el que le pertenece. Revincular el empaque actual cambia el vínculo para futuras capturas. Corregir una captura histórica usa `/corregir_captura`, requiere permiso de `auditoria`, actualiza el vínculo y recalcula la clave, factor, descripción y total de la fila histórica seleccionada; no recorre todas las capturas anteriores. Las rutas de listado administrativo, marcado de exportación y descargas además exigen expresamente rol `admin`.

### Relación con Auditoría y SICAR

Auditoría consulta capturas activas de una fecha o todos los pendientes sin exportar. Distingue pendientes y exportadas. El archivo generado es Excel XML con extensión `.xls`, columnas `Clave` y `Cantidad`, y cantidades acumuladas por clave:

- **Desdoble de cajas en modo VENTA:** si factor > 1 y hay bultos, resta bultos a la clave/código del empaque y suma `bultos × factor` a la clave de la pieza.
- **Bultos directos con factor ≤ 1:** suma bultos a la clave de la pieza.
- **Existencia suelta en modo VENTA:** se suma únicamente cuando se activa «Incluir físico», desactivado inicialmente.
- **CONSUMO:** resta `bultos × factor + existencia` a la clave de la pieza; esta resta no depende del interruptor de existencia física.
- Acumula las claves repetidas y omite resultados netos iguales a cero.

Exportar pendientes marca sus identificadores como `exportado=1` y registra la descarga. Una exportación completa de respaldo no vuelve a marcar los registros. Este indicador significa que el sistema generó/marcó la exportación; no demuestra que el archivo ya se importó o aplicó en SICAR. Capturar o exportar no actualiza directamente `cat_productos.existencia`, `bodega_inventario` ni las existencias del SICAR externo.

### API principal

Base: `/api/captura`.

| Método y ruta | Finalidad |
|---|---|
| `POST /verificar` | Resolver código y presentaciones disponibles. |
| `POST /guardar` | Guardar captura y, cuando corresponde, aprender vínculo. |
| `GET /historial` | Últimos 50 registros activos de hoy. |
| `GET /factores/:clave` | Factores activos conocidos, mayores que 1. |
| `GET /variantes/:clave_sicar`, `POST /agregar_variante`, `DELETE /variante/:id` | Gestión de presentaciones alternativas. |
| `POST /revincular`, `POST /corregir_captura` | Corregir vínculo futuro o vínculo y fila histórica. |
| `POST /eliminar` | Descartar lógicamente una captura. |
| `GET /admin_list`, `POST /marcar_exportados` | Consulta y control de pendientes/exportadas. |
| `POST /registrar_descarga`, `GET /historial_descargas`, `GET /logs_sistema` | Trazabilidad administrativa. |

### Ejemplo ficticio

El código `CAJA-DEMO` está asociado a `PIEZA-DEMO` con factor 12. Capturar 3 cajas y 5 piezas sueltas guarda 41 unidades. Al exportar VENTA genera `CAJA-DEMO: -3` y `PIEZA-DEMO: +36`; si se activa la inclusión de físico, la segunda cantidad es +41. Registrar después consumo interno de 2 piezas genera un ajuste de −2 para `PIEZA-DEMO`. Estas cantidades son un ejemplo explicativo, no registros consultados.

### Qué tiene registrado esta instalación

La lectura directa de la base local se efectuó mediante `SELECT` en una transacción de solo lectura. Los conteos siguientes representan esa instantánea, no una regla fija del sistema.

| Dato observado | Cantidad y significado |
|---|---|
| Vínculos aprendidos | 609, todos activos y los 609 enlazados con una clave presente en catálogo. 588 recuerdan modo VENTA y 21 CONSUMO. |
| Factores registrados en vínculos | VENTA: de 1 a 1,000 piezas; CONSUMO: de 1 a 500. Son equivalencias guardadas, no cantidades disponibles. |
| Variantes | 1 variante activa, de factor 10. |
| Historial de capturas | 2,345 filas para 315 claves SICAR distintas. Incluye capturas descartadas. |
| Capturas activas | 2,312: 2,279 marcadas exportadas y 33 pendientes de exportación. |
| Actividad por modo | VENTA activa: 2,215 exportadas y 32 pendientes. CONSUMO activo: 64 exportadas y 1 pendiente. |
| Capturas descartadas | 33, todas VENTA y no exportadas. No deben sumarse como pendientes operativos. |
| Descargas registradas | 13 de tipo `PENDIENTES_SICAR`; sus contadores declarados suman 1,100 registros. La suma no demuestra 1,100 capturas únicas ni coincide necesariamente con toda la historia de exportaciones. |

Estos datos muestran que la memoria de empaques se usa efectivamente y que existe tanto desdoble para venta como registro de consumo interno. Las 1,368 relaciones de códigos de proveedor de la base compartida ofrecen la tercera vía de reconocimiento, pero su cantidad no significa que cada una haya sido usada por una captura.

### Alcance y precauciones para otra IA

Este módulo y el módulo formal de Inventario tienen flujos y tablas diferentes. No debe interpretarse cada captura como un movimiento confirmado de stock ni como un conteo consolidado de inventario. El historial puede contener varias capturas de la misma clave y la exportación las acumula; no se encontró deduplicación de capturas por producto. El frontend impide guardar un total no positivo, pero el endpoint no reproduce una validación numérica completa equivalente. Las correcciones de vínculo convierten el nuevo factor a entero; el guardado normal lo convierte con `parseFloat`, mientras que el esquema instalado usa `INT` para `historial_rapido.factor` y `producto_variantes.factor`, y `DECIMAL(10,2)` para `configuracion_cajas.cantidad_unidades`. No debe suponerse soporte uniforme de factores fraccionarios. El SQL legado `database/auditoria.sql` no describe por sí solo todas las columnas que exige el código actual: para una integración debe usarse el esquema realmente instalado.

### Evidencias verificadas

- Graphify: `CapturaInteligente()` → `frontend/src/pages/CapturaInteligente.jsx:L20`; `captura.js` → `routes/captura.js:L1`.
- Identificación y prioridades: `routes/captura.js:12`.
- Cálculo, aprendizaje e historial: `routes/captura.js:198`, `routes/captura.js:262`.
- Corrección y descarte: `routes/captura.js:163`, `routes/captura.js:323`, `routes/captura.js:440`.
- Flujo y payload de pantalla: `frontend/src/pages/CapturaInteligente.jsx:122`, `frontend/src/pages/CapturaInteligente.jsx:167`, `frontend/src/pages/CapturaInteligente.jsx:348`.
- Desdoble y exportación: `frontend/src/pages/AuditoriaCaptura.jsx:121`.
- Autorización por módulo: `middleware/authorize.js:28`.

## 4. Inventario físico

### Propósito y alcance

Organiza un inventario físico por jornadas: copia el catálogo de productos, reparte grupos por la primera letra de la descripción entre empleados, recibe sus conteos, conserva correcciones y reconteos y permite que un administrador valide los resultados y descargue archivos para el flujo de SICAR. También recoge fotografías privadas de los productos.

Debe distinguirse de la pestaña «Inventario» dentro de Bodega. Este módulo cuenta los productos del catálogo en una jornada de trabajo; Bodega mantiene un saldo de almacén independiente. Contar, validar, cerrar una jornada o descargar el Excel **no cambia por sí mismo `cat_productos.existencia`, el saldo de Bodega ni una base externa de SICAR**. La excepción explícita sobre el catálogo es la eliminación administrativa de productos en cero, con requisitos específicos.

La interfaz está en `/inventario/:section?`, la API en `/api/inventario`, el servicio en `services/inventario-service.js` y las tablas se introducen en las migraciones 008 a 012.

### Personas, permisos y visibilidad

| Actor | Qué puede hacer |
| --- | --- |
| Administrador | Crear jornadas, asignar letras, revisar todas las cantidades y diferencias, corregir, pedir reconteos, validar productos o aprobar letras, confirmar ceros, eliminar productos elegibles del catálogo, descargar, cerrar y reabrir; administrar permisos de fotografía. |
| Empleado activo con permiso `inventario` | Ver jornadas en las que tiene asignaciones, consultar sus propios productos, registrar cantidades y observaciones mientras su letra esté pendiente, deshacer un cambio propio vigente y enviar letras completas a revisión. |
| Empleado con permiso adicional de fotografía | Subir imágenes de productos a los que tiene acceso. El permiso de inventario por sí solo no concede permiso para subir fotografías. |

El servidor aplica el dueño de la asignación en cada operación. El usuario autor se toma de la sesión autenticada. El empleado recibe un indicador booleano de diferencia con el sistema, pero no recibe la existencia de referencia ni la diferencia numérica. El administrador sí recibe ambas. La lista de empleados asignables se obtiene de `usuarios` y `usuario_permisos`: exige empleado activo con permiso de inventario.

Aunque una descripción anterior del módulo habla de avance global para el empleado, el código actual calcula «Mi avance» con las asignaciones visibles de su cuenta. El resumen administrativo sí reúne todas las letras de la jornada.

### Datos que lee y cómo los utiliza

| Origen / tabla | Datos relevantes | Uso |
| --- | --- | --- |
| `cat_productos` | `clave_sicar`, `codigo_barras`, `descripcion`, `existencia` | Al crear una jornada, copia todos los productos como referencia fija. Posteriormente consulta la existencia actual únicamente en el flujo de eliminación de ceros. |
| `usuarios`, `usuario_permisos` | Identidad, nombre, rol, activo, módulo y permiso | Elegir responsables, comprobar acceso y mostrar quién contó o revisó. |
| `inventarios` | `id`, `nombre`, `estado`, `creado_por`, `creado_en`, `cerrado_en` | Cabecera de la jornada; controla si admite modificaciones. Estados: `abierto` y `cerrado`. |
| `inventario_asignaciones` | `inventario_id`, `letra`, `usuario_id`, `estado`, `nota_revision`, `enviado_en`, `revisado_en`, `revisado_por` | Un responsable por letra y jornada. Estados: `pendiente`, `en_revision`, `aprobada`. |
| `inventario_partidas` | Copia de clave, código, descripción y `existencia`; `cantidad`, `observacion`, `version`, `contado_por`, `contado_en` | Una partida por producto y jornada. `cantidad = NULL` significa pendiente; `cantidad = 0` es un conteo real de cero. |
| `inventario_partidas` — control | `reconteo_pendiente`, `reconteo_nota`, `validado_por`, `cero_completado_por`, `exportado_version` | Distingue reconteo, aprobación individual, confirmación de cero y versión ya incluida en un lote nuevo. |
| `inventario_movimientos` | Partida, autor, cantidades y observaciones anterior/nueva, versión, tipo, marca `deshecho`, estado anterior de reconteo y fecha | Historial de conteos y reconteos; permite mostrar primera cantidad, valores posteriores y deshacer un cambio vigente. Incluye el tipo `eliminacion_catalogo`. |
| `inventario_operaciones` | Usuario, UUID `operacion_id`, partida, huella del contenido y respuesta guardada | Evita repetir un conteo si se reintenta después de perder la respuesta del servidor. |
| `inventario_foto_permisos` | Usuario, permiso, administrador que lo modificó y fecha | Autoriza las cargas de imágenes, independientemente del acceso a inventario. |
| `inventario_fotografias` | Clave SICAR, partida, autor, UUID, huella, MIME, bytes, contenido, fecha y marca de fragmentación | Guarda la imagen original y su trazabilidad. La clave relaciona fotografías entre jornadas. |
| `inventario_fotografia_partes` | Foto, número de parte y contenido binario | Conserva por partes las imágenes grandes y permite reconstruirlas. |
| `bodega_inventario`, `bodega_movimientos` | Existencia de registro o de historial para la clave | Bloquean la eliminación del producto en cero; no se usan para calcular el conteo de la jornada. |

La letra se calcula con `UPPER(LEFT(TRIM(descripcion), 1))`; una descripción vacía se agrupa en `#`. No se limita a las letras A–Z: utiliza el primer carácter real de la descripción. Una modificación posterior del catálogo no vuelve a generar la copia de una jornada existente.

### Flujo completo de una jornada

1. El administrador concede acceso al personal y crea una jornada con un nombre. La creación inserta la cabecera y copia el catálogo dentro de una transacción; si no hay productos, la rechaza.
2. En «Asignar letras» selecciona un empleado y una o varias letras. Reasignar una letra pendiente conserva sus cantidades y cambia el responsable; el responsable anterior deja de tener acceso. Una letra enviada o aprobada debe devolverse antes de reasignarla.
3. El empleado abre la jornada y ve una lista conjunta de sus productos. Se agrupan en «Volver a contar», «Por contar» y «Guardados», con búsqueda por descripción, clave o código. La interfaz puede cargar la lista completa por páginas para conservarla en el dispositivo.
4. Introduce la cantidad real y, si hace falta, una observación. El guardado automático se activa después de escribir, al salir del campo o al pulsar Enter. Una cantidad confirmada pasa al grupo de guardados. Puede modificarla mientras la letra permanezca pendiente.
5. El servidor compara `version`, comprueba acceso y estado y guarda cantidad, autor, fecha y movimiento anterior/nuevo. Incrementa la versión y elimina las marcas de validación y de reconteo correspondientes al valor anterior.
6. Una letra sólo puede enviarse a revisión cuando todos sus productos tienen cantidad y no tiene reconteos pendientes. El estado pasa de `pendiente` a `en_revision`; el empleado conserva la consulta, pero no puede seguir editando hasta que se devuelva.
7. El administrador examina en «Revisión» los productos contados por cada persona, su primera cantidad, la cantidad actual y el historial de conteos no deshechos. Puede corregir directamente, validar un producto, aprobar la letra completa, devolverla con una nota o pedir reconteo.
8. Descarga los productos aprobados conforme avanzan. Puede cerrar la jornada cuando todos estén asignados, contados y validados. Puede reabrirla después, conservando las cantidades y el historial anteriores.

El conteo acepta valores desde `0` hasta `99999999.99`, con hasta dos decimales; no acepta cantidades negativas ni una cadena vacía como cero. La observación admite hasta 1000 caracteres. El nombre de jornada admite hasta 120 caracteres.

### Diferencias, validación, correcciones y reconteos

La diferencia administrativa es:

```text
diferencia = cantidad física vigente − existencia copiada al crear la jornada
```

Una diferencia negativa indica menos unidades físicas que en la referencia; una positiva indica más. Es una comparación con la copia inicial, no necesariamente con la existencia actual del catálogo.

Un conteo es exportable cuando tiene cantidad, no tiene reconteo pendiente y cumple al menos una condición: su letra está aprobada, `validado_por` está informado o `cero_completado_por` está informado. Por eso el administrador puede validar un producto antes de que toda su letra esté terminada y descargar un avance parcial.

«Completar productos en cero» confirma **los conteos ya registrados como cero** de la jornada. No transforma en cero los productos pendientes con `cantidad = NULL`.

Una corrección borra la validación individual y la confirmación de cero de esa partida. Si su letra ya estaba aprobada, la devuelve a `en_revision`. Los demás productos con validación individual conservan esa validación; los que dependían exclusivamente de la aprobación de la letra dejan de ser exportables hasta revisar de nuevo.

Un reconteo puede afectar una partida o toda la letra. Guarda el valor anterior en movimientos, deja `cantidad = NULL`, incrementa `version`, activa `reconteo_pendiente`, conserva la instrucción y devuelve la asignación al empleado. El reconteo de letra exige motivo; el individual puede usar una instrucción predeterminada. Guardar el nuevo resultado elimina la marca pendiente. Deshacer ese nuevo guardado puede restaurar la solicitud de reconteo previa.

«Deshacer» sólo permite revertir un movimiento propio de tipo conteo que siga siendo la versión vigente y no se haya deshecho. Si otro guardado ocurrió después, la operación se rechaza. No borra el historial; marca el movimiento como deshecho, restaura el valor previo y vuelve a incrementar la versión.

### Continuidad sin conexión y protección frente a duplicados

El navegador conserva los cambios de conteo pendientes en un diario de `localStorage` separado por usuario y asignación. Guarda listas ya consultadas y fotografías pendientes en IndexedDB. Son datos locales del dispositivo; no llegan a otras computadoras hasta sincronizar con el servidor.

Cada envío utiliza un UUID estable `operacionId`. El servidor guarda su huella y su respuesta en la misma transacción que el conteo. Si recibe el mismo UUID y contenido devuelve la respuesta previa; si el contenido o producto difiere responde conflicto. La versión evita que un dato antiguo reemplace una corrección más reciente. Los conflictos y las denegaciones conservan el pendiente para que el usuario pueda resolverlo, en vez de sobrescribir silenciosamente.

La sincronización se intenta cuando vuelve la conexión y periódicamente mientras el módulo está abierto. No funciona con el navegador cerrado. Una revocación de acceso detectada impide utilizar la copia local de la asignación como si siguiera autorizada. Si falla el almacenamiento local, la interfaz informa que no puede garantizar el respaldo del dispositivo.

Para abrir la aplicación completa desde cero sin red, necesita preparación previa y un navegador que permita `inventory-sw.js`; habitualmente exige localhost o HTTPS. En un teléfono conectado a una IP HTTP de la red local, la página ya abierta puede conservar borradores aunque el navegador impida reabrir toda la aplicación sin red. El service worker guarda recursos estáticos, no una caché compartida de respuestas autenticadas.

### Fotografías

Admite JPG, PNG y WebP de hasta 5 MiB y comprueba MIME y firma del archivo. Las fotografías se guardan en MySQL; no se exponen como archivos públicos. Las que superan 512 KiB se dividen en partes de 256 KiB para poder conservar el original con límites pequeños de paquetes MySQL. Al reconstruirlas comprueba longitud y huella.

La galería administrativa selecciona la última imagen por `clave_sicar`, con búsqueda y descarga individual. Las imágenes anteriores siguen registradas. El empleado sólo consulta imágenes de productos que tiene asignados; la lectura requiere autenticación. La subida valida el permiso actual en base de datos, por lo que revocarlo tiene efecto en el siguiente intento. El UUID de carga también evita duplicar una foto si se pierde la respuesta.

El módulo almacena fotografías para identificar productos y preparar usos posteriores. No incluye una tienda en línea ni publicación pública del catálogo de imágenes.

### Productos en cero y eliminación del catálogo

El administrador puede consultar partidas con conteo vigente de cero y eliminar del catálogo local únicamente un producto que cumpla todo lo siguiente:

- Su conteo está confirmado o aprobado y no tiene reconteo pendiente.
- Su existencia actual en `cat_productos` también es cero.
- No existe una jornada posterior que incluya esa clave.
- No tiene un registro en `bodega_inventario`, incluso si ese registro está en cero.
- No tiene movimientos históricos en `bodega_movimientos`.

La eliminación borra la fila de `cat_productos` y registra `eliminacion_catalogo`; conserva la partida histórica y los conteos. No representa una orden para eliminar el producto en SICAR.

### Archivos de salida

| Descarga | Selección y efecto |
| --- | --- |
| «Lote nuevo», `tipo=nuevo` | Sólo versiones aprobadas que aún no aparecen como exportadas. Registra `exportado_version = version` al generar los datos. Una corrección aprobada posteriormente vuelve a ser nueva. |
| «Inventario total», `tipo=total` | Todos los productos actualmente aprobados. Puede repetirse sin marcar nuevas versiones. Es también la forma de recuperar cantidades si se perdió un lote descargado. |

El XLSX contiene «Inventario Completo» con columnas `Codigo` y `Existencia`; usa código de barras o, si falta, clave SICAR, y coloca la cantidad física aprobada como existencia. Añade «Codigos con 0 Inicial» cuando corresponde y «Detalle» con clave, descripción, letra, referencia, conteo, diferencia, empleado y observación. Los códigos se escriben como texto, preservando ceros iniciales, y los textos no se interpretan como fórmulas.

La descarga no importa automáticamente el archivo en SICAR. Tampoco prueba que el operador haya recibido o importado el XLSX: la marca del lote nuevo se guarda cuando el servidor selecciona sus versiones para exportarlas.

### Contrato principal de API

Base `/api/inventario`. Respuesta JSON ordinaria: `{ success: true, data }`; fotografías y Excel se entregan como binarios.

| Método y ruta relativa | Función |
| --- | --- |
| `GET /`, `POST /` | Listar jornadas visibles; crear jornada como administrador. |
| `GET /:id/resumen` | Letras, responsables, progreso, permisos y, para administrador, disponibilidad de exportación. |
| `POST /:id/asignaciones` | Asignar `{ usuarioId, letras }`. |
| `GET /asignaciones/:id/productos` | Productos con búsqueda y filtros `todos`, `pendientes`, `contados`, `reconteo`; `diferencias` sólo para administrador. `limit` de 1 a 100 y `offset`; orden por estado o ID. |
| `PUT /partidas/:id` | Guardar `{ cantidad, observacion, version, operacionId? }`. |
| `POST /movimientos/:id/deshacer` | Revertir conteo propio vigente. |
| `POST /asignaciones/:id/enviar` | Entregar letra completa a revisión. |
| `POST /asignaciones/:id/revisar` | `{ accion: aprobar/devolver/reconteo, nota }`. |
| `GET /:id/revision` | Historial y resultados agrupados por autor. |
| `POST /partidas/:id/validar` | Validar la versión vigente de un producto. |
| `POST /partidas/:id/reconteo` | Pedir reconteo de `{ version, nota? }`. |
| `POST /:id/completar-ceros` | Confirmar cantidades ya contadas en cero. |
| `GET /:id/productos-en-cero`, `DELETE /:id/productos-en-cero/:partidaId` | Revisar elegibilidad y eliminar un producto permitido del catálogo local. |
| `POST /:id/cerrar`, `POST /:id/reabrir` | Cerrar jornada validada o abrirla de nuevo. |
| `GET /:id/exportar?tipo=nuevo\|total` | Descargar XLSX; el tipo predeterminado es `total`. |
| `GET /permisos-fotografias`, `PUT /permisos-fotografias/:usuarioId` | Consultar empleados y cambiar `{ permitido }`. |
| `POST /partidas/:id/fotografia` | Cargar multipart `fotografia`, con `operacionId` opcional. |
| `GET /fotografias`, `GET /fotografias/:id/archivo` | Galería administrativa e imagen privada. |

### Ejemplo ficticio

Al abrir «Conteo de diciembre» se copia una caja de colores con referencia 12 y descripción que inicia en C. Se asigna C a una empleada. Cuenta 10 y escribe «dos cajas faltantes». El administrador observa diferencia `10 − 12 = −2`, pide reconteo y se conserva el primer 10 en el historial. La empleada cuenta 11; el administrador valida ese valor. El producto ya puede salir en el lote nuevo con existencia 11. El catálogo local sigue con la referencia que tenga por su propio proceso y Bodega conserva su saldo independiente; importar el Excel en SICAR es un paso posterior.

### Datos registrados observados

La consulta local de sólo lectura encontró una jornada abierta con **5709 partidas**, igual al número de productos del catálogo en la consulta. Tiene **una asignación pendiente**, para una letra y una cuenta. Sólo **una partida tiene cantidad**; las otras **5708 siguen en `NULL`**. La única cantidad registrada se encuentra en el grupo A. Hay **un reconteo pendiente**, **dos movimientos de inventario**, ningún conteo vigente de cero y ninguna fotografía, permiso fotográfico ni operación idempotente registrada.

Hay una fila con `validado_por` informado y una con `exportado_version` informado. Una consulta conjunta con el predicado real de aprobación encontró **una partida validada efectiva**, sin reconteo en la partida que tiene la marca individual de validación. Son **163 partidas asociadas a la única letra asignada**. La marca de versión exportada no demuestra que un Excel se haya importado en SICAR; para saber si corresponde a la versión vigente deben compararse ambos valores.

Existen **22 grupos de iniciales**. Los más grandes son L, con 1323 productos; P, con 989, y C, con 860. También existe un grupo `/` con cuatro productos, evidencia de que la distribución sigue el primer carácter de la descripción y no sólo letras alfabéticas. La copia de 5709 productos permite comenzar el inventario, pero el estado observado representa un avance de conteo muy inicial.

Estos datos describen el estado consultado para este documento, no son límites ni capacidades máximas del módulo. Los conteos proceden de consultas agregadas de solo lectura a las tablas descritas; son una fotografía, no una regla fija del sistema.

### Evidencia de implementación

- Graphify identificó `Inventario()` en `frontend/src/pages/Inventario.jsx:L26`, `InventoryCount()` y los componentes de caché y sincronización; estas referencias se contrastaron con los archivos actuales.
- `services/inventario-service.js:181`: creación y copia del catálogo; `:195`: resumen y alcance del empleado; `:224`: asignación; `:247`: listado y ocultamiento de existencia al empleado.
- `services/inventario-service.js:302`: guardado, versión e idempotencia; `:335`: deshacer; `:364`: envío; `:376`: revisión; `:397`: historial por usuario.
- `services/inventario-service.js:449`: validación individual; `:464`: confirmar ceros; `:478`: elegibilidad; `:503`: eliminación; `:528`: reconteo; `:553`: exportación; `:599`: fotos; `:666`: cierre.
- `database/migrations/008_inventory_counts.js:4`, `009_inventory_recounts.js:3`, `010_inventory_offline_photos.js:4`, `011_inventory_zero_completion.js:3`, `012_inventory_count_validation.js:3`: esquema persistente.
- `frontend/src/features/inventario/InventoryEmployeeCount.jsx:42`: lista de trabajo por cuenta; `inventoryOffline.js:1`: IndexedDB; `inventoryCountJournal.js:1`, `useInventoryAutosave.js:1`, `useInventoryBackgroundSync.js:1`: diarios y reintentos.
- `services/inventario-export.js:21`: estructura exacta del XLSX. `routes/inventario.js:1`: rutas, permisos y lectura privada de archivos. `docs/operations/inventario.md`: guía operativa complementaria.

## 5. Bodega

### Propósito y diferencia con Inventario físico

Controla las unidades que se tienen almacenadas en bodega mediante un saldo por producto, ubicación textual y bitácora de movimientos. Permite buscar o escanear productos existentes en el catálogo maestro, capturar existencias, dar salidas y producir archivos Excel con el saldo resultante.

La pantalla se llama «Bodega / Inventario» y tiene tres espacios: «Captura», «Salida» e «Inventario». La tercera pestaña consulta el saldo del almacén; es distinta del módulo de jornadas de Inventario físico. No reparte letras, no tiene aprobación de conteos ni conserva un diario sin conexión como el módulo de Inventario físico.

Su existencia es **`bodega_inventario.existencia`**, independiente de **`cat_productos.existencia`** y de **`inventario_partidas.cantidad`**. Registrar una entrada, un ajuste o una salida de Bodega no actualiza esas otras cantidades ni una base externa de SICAR. El Excel sirve para el trabajo posterior del operador.

### Permisos

El módulo exige sesión y acceso `bodega`; el administrador tiene acceso por su rol. Un empleado con ese permiso puede consultar, buscar y leer historial, pero todas las rutas que modifican Bodega además exigen explícitamente `rol = admin`. La interfaz muestra controles de captura, pero la autorización decisiva está en el servidor: permiso de lectura no implica capacidad real de guardar.

El autor del movimiento se obtiene de la sesión y se guarda como `usuario_id`. La ubicación es un texto libre por producto, con valor por defecto «Bodega Principal»; el esquema no implementa saldos separados por múltiples ubicaciones de una misma clave.

### Datos que lee y escribe

| Tabla | Campos relevantes | Cómo los usa |
| --- | --- | --- |
| `cat_productos` | `clave_sicar`, `codigo_barras`, `descripcion`, `fecha_actualizacion` | Comprueba que el producto exista; resuelve escaneos por clave o código de barras y aporta la descripción. No se crea un producto maestro nuevo desde Bodega. |
| `bodega_inventario` | `clave_sicar` como clave primaria real, `existencia DECIMAL(10,2)`, `ubicacion`, `fecha_actualizacion` | Saldo actual de almacén por clave. La ruta actualiza sus cantidades y ubicación. |
| `bodega_movimientos` | `id`, `clave_sicar`, `tipo`, `cantidad`, `usuario_id`, `fecha`, `notas` | Historial de `ENTRADA`, `SALIDA` y `AJUSTE`. En un ajuste la cantidad registrada es el saldo absoluto fijado; en entrada y salida es la cantidad del movimiento. En la base observada `tipo` es `VARCHAR(20)` y `cantidad` es `INT`. |
| `usuarios` | `id`, `nombre` | Traduce el autor del movimiento a un nombre legible en el historial. |

El archivo de instalación propone relaciones de ambas tablas con `cat_productos.clave_sicar`; el código también comprueba la presencia del producto para las altas y ajustes. No debe asumirse que la estructura real sea idéntica al archivo SQL: la base consultada presenta diferencias, por ejemplo no tiene `id` en `bodega_inventario` y guarda la cantidad de movimientos como entero aunque el saldo sea decimal. Por tanto, no debe prometerse que el historial de esta instalación conserve cantidades fraccionarias con la misma precisión que el saldo.

La clave identifica el producto. Aunque el sistema sí tiene `producto_variantes`, las rutas de Bodega no consultan esa tabla; no convierten por sí solas unidades según sus factores. Tampoco implementan lotes, caducidades, reservas ni demanda. La operación se realiza sobre la clave del catálogo que se resolvió, sin un desglose adicional de almacén por variante.

### Consulta de existencias

La pestaña «Inventario» obtiene las filas de Bodega con existencia **mayor que cero** y descripción del catálogo mediante un `JOIN`. Puede filtrar por parte de la clave o descripción. Ordena por actualización más reciente y devuelve un **máximo de 100 filas**, sin paginación en esa ruta.

Por tanto, «Exportar Todos» significa todos los resultados actualmente cargados, sujetos al filtro y al máximo de 100; no garantiza exportar toda la tabla. Las filas con saldo cero quedan registradas, pero no aparecen en esta consulta. La búsqueda exacta por clave o código sí puede devolver un producto sin registro previo de Bodega, con existencia cero y ubicación predeterminada.

Cada fila muestra clave, descripción, existencia de almacén, ubicación y última modificación. Permite selección de filas, historial, salida de las seleccionadas y eliminación del registro de Bodega.

### Captura por escáner y ajuste masivo

1. El operador escanea o escribe una clave o código. La API resuelve el producto contra el catálogo maestro y devuelve su saldo actual de Bodega, o cero si aún no existe.
2. Se abre un diálogo de cantidad. Para un producto nuevo en la lista, la interfaz propone como nueva cantidad **saldo de Bodega leído + cantidad capturada**. Si el producto ya está en la lista, suma a su cantidad provisional. También se puede editar directamente la cantidad y la ubicación.
3. La lista es una preparación en memoria de la pantalla; el usuario puede quitar filas o generar un Excel sin guardar.
4. «Guardar» envía las filas a `/guardar-lote`. El servidor procesa el lote dentro de una transacción: comprueba cada clave, bloquea el registro de saldo y lo inserta o reemplaza con la cantidad recibida.
5. Registra cada fila como **`AJUSTE`**, con nota «Ajuste masivo por escáner». No registra la diferencia como una entrada independiente.

Este detalle es esencial para una IA que reutilice la API: el endpoint de lote recibe **existencias finales absolutas**, aunque el diálogo del escáner se sienta como una suma. No debe mandarse sólo el incremento esperando que el servidor lo sume.

El lote actual omite cantidades iguales a cero y claves que ya no están en el catálogo; no devuelve una lista detallada de las omitidas. No equivale al flujo de Inventario físico, que acepta y valida conteos explícitos de cero. La pantalla no implementa sincronización sin conexión ni control de versión para esta preparación; un saldo calculado a partir de una lectura antigua puede reemplazar uno más reciente al guardarse como ajuste.

### Salidas y baja por selección

Hay dos entradas al mismo proceso: escanear productos en la pestaña «Salida» o seleccionar productos de la pestaña «Inventario» y pulsar «Bajar de Bodega».

El usuario indica cantidad a bajar y notas. La interfaz impide bajar cantidades mayores que la existencia leída. El servidor vuelve a leer y bloquear el saldo actual dentro de una transacción y comprueba que alcance; la validación del navegador no es la única protección.

```text
saldo_nuevo = saldo_actual_en_Bodega − cantidad_a_bajar
```

Si una fila válida carece de registro o no tiene suficiente saldo, falla el lote y la transacción revierte sus cambios. Las cantidades no positivas se omiten. Una salida que consume todo el stock deja el registro con existencia cero. Cada salida guarda un movimiento `SALIDA`, el usuario y una nota que incluye, cuando existe, el texto del operador.

«Confirmar salida y generar Excel» primero envía el lote al servidor y después produce el archivo. «Solo generar Excel» calcula el archivo desde los valores de la pantalla y **no descuenta existencias**. El archivo de salida usa como existencia el saldo leído en pantalla menos la cantidad a bajar. Si hubo movimientos concurrentes, ese cálculo del cliente no garantiza coincidir con el saldo final calculado con el valor vigente por el servidor.

### Operación individual y eliminación

La API también ofrece `/guardar` con `{ clave_sicar, tipo, cantidad, ubicacion, notas }`. Para los tres tipos previstos aplica:

| Tipo | Resultado |
| --- | --- |
| `ENTRADA` | `saldo_actual + cantidad` |
| `SALIDA` | `saldo_actual − cantidad`, exigiendo stock suficiente |
| `AJUSTE` | `cantidad` como nuevo saldo absoluto |

Esta ruta individual exige cantidad positiva, así que no debe describirse como una manera general de establecer cero. El flujo de pantalla de captura utiliza `/guardar-lote`, no esta ruta individual.

Eliminar un registro utiliza `/eliminar`: borra su fila de `bodega_inventario` y añade al historial un `AJUSTE` de cantidad cero con nota «Registro de bodega eliminado». No elimina el producto del catálogo ni sus movimientos de Bodega. En consecuencia, borrar el saldo no elimina el historial que puede impedir una posterior eliminación del catálogo desde Inventario físico.

### Excel y límites de integración

Todos los archivos se construyen en el navegador con columnas `Clave` y `Existencia`:

- Captura: clave SICAR y cantidad final preparada, hoja `InventarioBodega`.
- Consulta general o selección: clave SICAR y saldo cargado de Bodega, hoja `InventarioCompleto`.
- Salida: clave SICAR y saldo de pantalla menos cantidad a bajar, hoja `SalidaBodega`.

Se generan nombres con fecha como `Inventario_Bodega_YYYY-MM-DD.xlsx` o `Salida_Bodega_YYYY-MM-DD.xlsx`. Esta exportación usa clave SICAR; no debe confundirse con el XLSX de Inventario físico, que usa columna `Codigo` y prefiere el código de barras.

No hay en estas rutas una importación automática a SICAR, conexión de ventas que descuente almacén, reserva por pedido, cálculo de demanda ni un enlace que sume automáticamente una recepción a Bodega. Las relaciones confirmadas son el catálogo compartido, la identificación del autor y la comprobación de Bodega que hace Inventario físico antes de permitir eliminar un producto en cero.

### Contrato principal de API

Base `/api/bodega`.

| Método y ruta relativa | Función y respuesta |
| --- | --- |
| `GET /?q=` | Array de saldos positivos con descripción, ubicación y fecha; máximo 100. |
| `GET /buscar/:clave` | Producto por clave SICAR o código de barras, más existencia y ubicación de Bodega; 404 si no está en el catálogo maestro. |
| `POST /guardar` | Movimiento individual, sólo administrador; respuesta `{ success: true }`. |
| `POST /guardar-lote` | `{ movimientos: [{ clave_sicar, cantidad, ubicacion }] }`; ajuste absoluto por fila, sólo administrador. |
| `POST /bajar-lote` | `{ movimientos: [{ clave_sicar, cantidad_bajar, notas }] }`; resta con comprobación de stock, sólo administrador. |
| `POST /eliminar` | `{ clave_sicar }`; elimina el saldo de Bodega y registra ajuste de eliminación, sólo administrador. |
| `GET /:clave/historial` | `{ success: true, data }`; movimientos por fecha descendente, unidos al nombre de usuario. |

### Ejemplo ficticio

Un cuaderno tiene 30 piezas en Bodega y 75 como existencia del catálogo. En Captura se escanean 5 piezas nuevas: la pantalla prepara 35 y el lote guarda un ajuste absoluto de 35. Después se bajan 8 hacia el mostrador: el saldo de Bodega queda en 27 y se registra una salida de 8. El catálogo conserva sus 75 hasta que su propio proceso lo actualice. El Excel de salida contiene `Clave` y `Existencia = 27`; generarlo sin confirmar la salida habría dejado el saldo operativo en 35.

### Datos registrados observados

En la consulta de sólo lectura existen **51 productos en `bodega_inventario`**, todos con saldo positivo y ubicación informada. No hay registros con saldo cero o negativo. Se encontraron **55 movimientos**, todos de tipo `AJUSTE`; por ello el historial disponible evidencia captura o ajuste de existencias, pero no evidencia todavía uso de entradas o salidas registradas con sus respectivos tipos.

El sistema contiene además **una variante activa con factor 10**, cuya conversión pertenece a Captura Inteligente y no a estas rutas de Bodega. El catálogo completo contiene **5709 productos**: 2979 con existencia positiva, 2414 en cero y 316 con existencia negativa. Estas cifras pertenecen al catálogo, no al saldo de Bodega; no deben sumarse ni tratarse como la misma existencia.

Con 51 saldos positivos actuales, una consulta sin filtro cabe en el límite de 100. El límite sigue siendo una restricción real para futuros crecimientos. Los datos proceden de consultas agregadas de solo lectura a las tablas descritas.

### Evidencia de implementación

- Graphify identificó `Bodega()` en `frontend/src/pages/Bodega.jsx:L21` y su relación de importación con `frontend/src/App.jsx:L8`; se contrastó el comportamiento con código actual.
- `routes/bodega.js:11`: consulta, stock positivo y límite de 100; `:34`: movimiento individual; `:90`: eliminación; `:117`: búsqueda exacta; `:135`: ajuste masivo; `:186`: historial; `:203`: salidas por lote.
- `frontend/src/pages/Bodega.jsx:47`: carga de saldos; `:70`: escaneo de captura; `:104`: escaneo de salida; `:159`: guardado de lote; `:177`: exportación de captura; `:199`: exportación de resultados; `:268`: cálculo del Excel de salida; `:285`: confirmación de baja; `:878`: suma propuesta por el diálogo del escáner.
- `setup_bodega.sql:1` y `:12`: campos, tipos, unicidad de clave y relaciones con el catálogo. `middleware/authorize.js:36`: autorización del módulo; `routes/bodega.js:35`: requisito administrativo de escritura.
- `services/inventario-service.js:478` y `:503`: lectura de los registros e historial de Bodega para bloquear la eliminación del catálogo desde Inventario físico.

## 6. Avisos de Precios

### Qué resuelve

Avisos de precio coordina aumentos del precio de venta entre instalaciones/sucursales. Cada aviso identifica un artículo recibido, conserva el precio anterior y el nuevo y permite conocer qué sucursales confirmaron el cambio, quién lo confirmó y cuándo.

El cambio de precio en SICAR y en las etiquetas de cada sucursal es manual. Crear, recibir o confirmar un aviso no modifica el precio del catálogo ni comprueba automáticamente que el SICAR externo ya tenga el precio anunciado. Tampoco es una alerta calculada automáticamente por el costo de una factura: un administrador introduce y envía el aumento de precio de venta.

### Flujo operativo

1. Desde Recepciones, un administrador abre una factura/recepción y elige «Avisar aumento de precio» en un artículo.
2. Escribe precio de venta anterior, nuevo y nota opcional. La interfaz puede precargar el precio anterior si el artículo trae un precio de venta de referencia; si no lo tiene, pide consultarlo e introducirlo.
3. El backend consulta el artículo y la cabecera de su recepción para resolver producto, descripción y folio. Prefiere `clave_final`, después `clave_sicar` y finalmente la clave del catálogo reconocida por código de barras. Rechaza el aviso si no consigue clave ni código reconocido.
4. Guarda el aviso y los destinatarios con estado pendiente. En Central registra un evento para distribuirlo. En una sucursal deja una operación local pendiente hasta enviarla a Central.
5. En la pantalla «Avisos de precios» se busca por producto, clave/código o folio; se filtran todos, avisos con alguna sucursal pendiente o avisos confirmados en todas. La interfaz muestra 25 avisos por página y actualiza su consulta cada 15 segundos.
6. Cada sucursal cambia manualmente SICAR y sus etiquetas; después pulsa «Confirmar cambio en mi sucursal» y «Ya cambié el precio».
7. El backend obtiene la sucursal desde la identidad local, verifica que sea destinataria, guarda usuario y fecha de confirmación y comparte el avance. No permite elegir otra sucursal para confirmar en su nombre.

### Datos y modelo persistente

| Tabla | Datos relevantes | Cómo se utiliza |
|---|---|---|
| `historial_items` + `historial_remisiones` | Identificador del artículo, `clave_final`, `clave_sicar`, código de proveedor, descripción original y número de remisión | Fuente del producto y folio al crear un aviso. El folio y la descripción quedan como copia histórica del aviso. |
| `cat_productos` | Clave SICAR y código de barras | Reconoce la identidad del artículo cuando el vínculo de recepción lo permite. El aviso no actualiza el catálogo. |
| `cliente_configuracion` + `sucursales` | Identidad local, nombre, rol Central/sucursal, vínculos activos y configuración de confianza | Reutiliza la instalación y los enlaces ya configurados en Clientes. Sin identidad/vínculo requerido no permite emitir ni confirmar. |
| `precio_avisos` | UUID, sucursal de origen y nombre, artículo de recepción, clave, barras, descripción, folio, precios, nota, creador, fecha y `idempotency_key` | Cabecera histórica e inmutable del aumento. Precio anterior y nuevo son `DECIMAL(12,2)`. |
| `precio_aviso_sucursales` | Aviso, sucursal y nombre, estado, fecha de confirmación, identificador y nombre de quien confirmó | Una fila por destinatario. Clave compuesta `(aviso_id,sucursal_id)`; conserva el avance independiente de cada sucursal. |
| `precio_operaciones_sync` | UUID, secuencia, sucursal, aviso, tipo, payload, hash, estado y fechas | Cola persistente de avisos/confirmaciones pendientes y control de operaciones repetidas. |
| `precio_eventos_sync` | Cursor global, aviso y snapshot JSON | Central publica estados completos que reciben las sucursales mediante lectura incremental. |
| `precio_sync_estado` | Alcance local y último cursor recibido | Mantiene el avance de sincronización de precios separado del de Clientes. |

### Reglas y cálculos

- Solo acepta aumentos: `precio_nuevo > precio_anterior`.
- Ambos precios deben ser positivos, en MXN y con máximo dos decimales. La validación convierte a centavos enteros para comparar sin depender de redondeos de coma flotante.
- El creador debe ser administrador. La creación exige que el artículo exista en una recepción y que la instalación tenga identidad válida y, cuando es sucursal, vínculo con Central.
- Una confirmación repetida devuelve el estado ya confirmado sin generar otra confirmación equivalente. Un snapshot antiguo no puede regresar una sucursal confirmada a pendiente.
- La clave de idempotencia identifica el mismo intento de creación dentro de la sucursal. Repetir el intento con el mismo contenido devuelve el aviso existente; reutilizar la clave con otro artículo/precios/nota se rechaza.
- Un aviso está pendiente si al menos una destinataria sigue pendiente. Se considera confirmado cuando ninguna destinataria permanece pendiente. Los contadores del resumen abarcan todos los avisos, no solo la página visible; muestra cinco avisos recientes.
- Precio de compra/costo y precio de venta son conceptos distintos; el aviso conserva importes introducidos para venta y no recalcula márgenes ni impuestos.

### Destinatarios y trabajo sin conexión

Central asigna como destinatarias su instalación y las sucursales activas y vinculadas al recibir o crear el aviso; incluye siempre el origen. Una sucursal desconectada conoce inicialmente su propio destino: al llegar a Central se asigna la lista de destinatarios. El aviso puede crearse y guardarse sin comunicación actual con Central siempre que la sucursal ya esté configurada y vinculada.

Los destinatarios son parte del historial. Una sucursal incorporada después recibe el historial por sincronización, pero no se agrega retroactivamente como destinataria de avisos anteriores. Los destinatarios previos se conservan aunque cambien los vínculos o la actividad de una instalación.

Avisos y confirmaciones se guardan antes de enviarse. La pantalla distingue «Pendiente de sincronizar con la Central» del estado pendiente de cambio de precio de una sucursal: son estados diferentes. El mecanismo de Clientes intercambia el subcanal de precios cada 15 segundos cuando puede, con reintentos tras fallos. Los lotes tienen límite de 100 operaciones/eventos y 256 KiB de JSON; se validan cursores, identidad, firmas del transporte y acuses. Las operaciones ya reconocidas no se duplican y las confirmaciones locales no se pierden al recibir snapshots anteriores. Una Central antigua que no soporte este subcanal no completa su sincronización; los pendientes se conservan hasta actualizarla.

### Actores y permisos

Todas las rutas requieren autenticación. Administradores y empleados con permiso `recepciones` pueden consultar la lista y confirmar el cambio de su propia instalación. El resumen también se permite a empleados con permiso `dashboard`. La creación exige explícitamente rol administrador. El menú `avisos-precios` se autoriza a través del permiso `recepciones`, no de una asignación independiente llamada avisos.

### API principal

| Método y ruta | Resultado |
|---|---|
| `GET /api/avisos-precios` | Lista paginada y filtrada, total, identidad local y estado de configuración/vinculación. |
| `GET /api/avisos-precios/resumen` | Conteos globales de avisos pendientes/confirmados y cinco recientes. |
| `POST /api/avisos-precios` | Crea aviso desde `itemId`, precios, nota y clave de idempotencia. |
| `POST /api/avisos-precios/:id/confirmar` | Confirma exclusivamente el destino de la instalación local. |

La sincronización viaja por la infraestructura `/api/clientes-sync`; no se encontró una API pública independiente de sincronización de precios que el operador deba configurar.

### Ejemplo ficticio

Una recepción ficticia `REC-DEMO` contiene el producto `PLUMA-DEMO`. El administrador envía un aumento de $10.00 a $12.00. Central, Sucursal A y Sucursal B empiezan pendientes. Sucursal A cambia SICAR y etiquetas y confirma: se guarda su usuario y fecha, y el aviso muestra «1 de 3 sucursales confirmaron». Aunque Central ya haya recibido este acuse, el aviso sigue pendiente mientras las otras dos no confirmen. Este ejemplo no representa registros reales.

### Límites para otra IA

No interpretar la confirmación humana como una verificación técnica del precio externo. No utilizar el precio nuevo del aviso como si ya fuera el valor vigente de `cat_productos`. No asumir que todos los equipos tienen instalado el módulo solo porque esta copia del código lo contiene. No mezclar estado de sincronización con estado de cambio de precio. No inferir que Clientes, Inventario o Bodega cambian sus cantidades por emitir un aviso. En las rutas revisadas no existe edición ni eliminación de avisos por el usuario.

### Qué tiene registrado esta instalación

La instantánea de solo lectura de las tablas de avisos y sincronización contiene:

- **7 avisos**, los 7 con precio nuevo mayor que el anterior y los 7 originados en un artículo de recepción.
- **21 destinatarios de aviso**, todos en estado `pendiente`; no hay confirmaciones registradas en esta instantánea. Por ello los siete avisos tienen destinatarios pendientes.
- **6 operaciones de sincronización**, todas de tipo `aviso` y estado `sincronizado`.
- **0 eventos de Central** en `precio_eventos_sync` y una fila de estado/cursor local. La ausencia de eventos locales no significa ausencia de avisos; estas tablas cumplen papeles distintos en una instalación sucursal y en Central.

Una operación de aviso sincronizada acredita el registro de su intercambio, no el cambio de precio en las sucursales. Los 21 destinatarios son filas históricas de avisos; no equivalen necesariamente al número de instalaciones actualmente vinculadas. La lectura de estas tablas no comprueba conectividad de red actual.

### Evidencias verificadas

- Graphify: `avisos-precios.js` → `routes/avisos-precios.js:L1`; `Avisos de precios entre sucursales` → `docs/operations/avisos-precios.md:L1`; `AvisosPrecios()` → `frontend/src/pages/AvisosPrecios.jsx:L17`.
- Permisos y API: `routes/avisos-precios.js:11`, `routes/avisos-precios.js:21`, `routes/avisos-precios.js:32`, `routes/avisos-precios.js:47`.
- Esquema: `database/migrations/006_price_notices.js:6`.
- Validación monetaria: `services/price-notice-service.js:45`.
- Identidad, datos de recepción y destinatarios: `services/price-notice-service.js:100`, `services/price-notice-service.js:222`, `services/price-notice-service.js:355`.
- Creación, confirmación y protección de estados: `services/price-notice-service.js:392`, `services/price-notice-service.js:433`, `services/price-notice-service.js:272`, `services/price-notice-service.js:502`.
- Consulta y resumen: `services/price-notice-service.js:326`, `services/price-notice-service.js:340`.
- Transporte periódico: `services/client-sync-service.js:754`; operación documentada: `docs/operations/avisos-precios.md:1`.

## 7. Recepción (Activos) / Recepciones activas

### Qué hace y qué significa el nombre

El módulo implementado recibe **mercancía de proveedores** mediante remisiones y facturas. Permite importar sus partidas, relacionarlas con productos del catálogo SICAR, capturar cantidades físicas y presentaciones, revisar costos y preparar una carga de existencias para SICAR. En la interfaz se trabaja con recepciones activas y existe otra pantalla de historial. En el código revisado no hay un subsistema de activos fijos, depreciaciones, resguardos patrimoniales o mantenimiento de equipos. Si se le llama «recepción de activos», otra IA debe entender aquí **recepción de mercancía / recepciones activas**, hasta que el negocio precise un significado diferente.

La unidad de trabajo es una **remisión** (`historial_remisiones`), y cada producto de esa remisión es una **partida** (`historial_items`). Una factura no modifica automáticamente el catálogo ni una base externa SICAR: guarda datos locales y genera un archivo que una persona puede importar.

### Quién puede usarlo

- Administrador: puede subir y previsualizar archivos, asignar proveedor, editar cantidades y costos, revisar referencias comerciales, enviar partidas a rectificación, eliminar partidas, exportar y finalizar.
- Empleado con permiso `recepciones`: consulta los documentos y captura `clave_final`, `cantidad`, `existencia_lapiz`, `es_paquete` y `piezas_por_paquete`. La API elimina de sus respuestas costos, precios y proveedor; no depende únicamente de ocultar controles visuales.
- El historial requiere permiso `historial-recepciones`. Sus modificaciones, notas y exportaciones requieren administrador y documento en `PENDIENTE`. La política del historial es más restrictiva que la de la pantalla de recepciones.
- `cantidad_real` aparece como alias admitido por la ruta y se convierte en `cantidad`, pero no figura en la lista de campos permitidos al empleado; para el empleado se usa el nombre `cantidad`.

### Datos que consulta y cómo los aprovecha

| Tabla / dato | Qué contiene | Cómo lo usa |
|---|---|---|
| `historial_remisiones` | `id`, `numero_remision`, `proveedor`, `fecha_carga`, `estado` | Lista documentos activos, agrupa partidas por folio, decide si pueden seguir editándose y filtra el historial. |
| `historial_items` | Identidad: `id`, `remision_id`, `codigo_proveedor`, `descripcion_original`, `clave_sicar`, `clave_final` | Conserva el texto original del proveedor y la vinculación final al producto interno. |
| `historial_items` | Cantidades: `cantidad`, `existencia_lapiz`, `es_paquete`, `piezas_por_paquete` | Distingue cantidad facturada en piezas, presentación en cajas o piezas y dato físico capturado; calcula diferencias y exportación. |
| `historial_items` | Costos e impuestos: `costo_unitario`, `costo_es_por_pieza`, `aplica_iva`, `iva_tasa`, `costo_incluye_iva`, `aplica_descuento`, `aplica_descuento_manual` | Normaliza costos heredados, evita volver a sumar IVA incluido, aplica reglas del proveedor y calcula costo final por pieza. |
| `historial_items.revision_pendiente` | Marca de revisión; el valor `2` representa envío a rectificación / rechazo pendiente | Señala la partida y bloquea la finalización mientras permanezca rechazada. |
| `historial_items.estado_item` | Clasificación guardada de la partida, por ejemplo `OK` o `REVISION` | Es un dato distinto del estado de la remisión y de `revision_pendiente`; no debe traducirse automáticamente a rechazo vigente. |
| `rel_codigos_proveedor` | `codigo_proveedor`, `clave_sicar`, `es_paquete`, `piezas_por_paquete` | Reutiliza asociaciones y presentaciones aprendidas previamente; al finalizar vuelve a guardar asociaciones válidas. La consulta relaciona por código de proveedor, sin usar un proveedor como segunda dimensión de la llave. |
| `cat_productos` | `clave_sicar`, `codigo_barras`, `descripcion`, `precio_compra`, `precio_venta` | Valida claves por coincidencia exacta y aporta descripción, costo y venta actuales como referencias. |
| `recepcion_notas` | Documento, partida opcional, texto, creador y fecha | Conserva observaciones del historial a nivel documento o partida. |
| `recepcion_bitacora` | Documento, partida, usuario, campo, valor anterior, valor nuevo, fecha | Permite reconstruir cambios de captura, importación XML y finalización. |
| `usuarios` | Identidad del usuario | Identifica responsables en notas y bitácora. |

Al leer las partidas, resuelve la clave sugerida en este orden: `clave_final` → `clave_sicar` de la partida → clave de la memoria → clave del catálogo. El catálogo se busca por las claves disponibles o por `codigo_proveedor = codigo_barras`. La configuración de paquete usa primero la partida y solo recurre a la memoria si `es_paquete` es `NULL`; un cero explícito no equivale a «sin configurar».

### Flujo de principio a fin

1. **Importar un XML o CSV.** El administrador selecciona hasta cinco archivos; se admite un máximo de 10 MB por archivo, 20 MB para la carga completa y 10 000 partidas en total. Se comprueban extensión, tipo MIME y estructura. Los archivos temporales se eliminan después del procesamiento.
2. **Previsualizar sin guardar.** El servidor analiza los archivos y consulta si cada folio ya existe. Informa si es nuevo, actualiza un documento no finalizado o está bloqueado porque el folio ya fue finalizado; también calcula un resumen y advertencias.
3. **Guardar.** El servidor crea la cabecera en `PENDIENTE` o actualiza la cabecera existente. Por cada `remision_id + codigo_proveedor`, actualiza la partida existente o inserta una nueva. Es una actualización por código, no una sustitución completa del documento: una partida antigua omitida en la nueva carga no se elimina automáticamente.
4. **Relacionar y capturar.** La pantalla combina archivo, memoria y catálogo. El usuario confirma la clave, define caja/pieza y piezas por caja, captura el dato físico y corrige lo permitido por su rol. Los cambios se guardan automáticamente mediante peticiones por campo y bloqueos transaccionales.
5. **Revisar costos y diferencias.** El administrador consulta costo final, costo del catálogo, precio actual, sugerencias con recargos de 20 % y 30 %, y diferencia entre dato físico y presentación facturada. Puede crear un aviso de precio desde una partida; eso utiliza el módulo de avisos, no cambia directamente el precio del catálogo.
6. **Resolver casos especiales.** Puede marcar una clave `FALTANTE` o `DEVOLUCION`, o enviar la partida a rectificación (`revision_pendiente = 2`). Las claves especiales se excluyen del archivo de existencias y del aprendizaje de relaciones.
7. **Exportar para SICAR.** Genera un archivo `.xls` basado en XML Spreadsheet, con columnas `Clave` y `Existencia`, agrupado por clave. No es una llamada de actualización a SICAR.
8. **Finalizar.** La API bloquea la remisión, comprueba errores, aprende relaciones válidas y cambia a `FINALIZADO` en una misma transacción. La finalización se registra en bitácora. Después ya no admite edición de partidas ni una nueva importación con el mismo folio.
9. **Consultar el historial.** Se buscan documentos por fecha, proveedor, estado, folio o producto. El detalle recupera partidas, notas y cambios. El historial conserva también estados finalizados.

### Cómo interpreta XML y CSV

**XML:** lee la estructura de comprobante CFDI, emisor y conceptos, aceptando elementos con o sin prefijo `cfdi:`. El folio interno se construye concatenando `Serie + Folio`, convirtiendo a mayúsculas y eliminando caracteres distintos de A–Z y 0–9. Detecta proveedor a partir de RFC o nombre, con reglas para TONY, PAOLA/OPERADORA, OPTIVOSA, MEGAMER y SINDESC; otros caen en MANUAL. De cada concepto toma `NoIdentificacion`, `Descripcion`, `Cantidad` y `ValorUnitario`. Si hay traslado de IVA `002` con tasa positiva, suma ese IVA al valor unitario y conserva la tasa y la marca de que el costo ya lo incluye. La existencia de `Descuento` en un concepto activa una bandera; no se descuenta automáticamente el importe exacto del atributo XML, sino la regla porcentual del sistema.

**CSV:** interpreta columnas por posición: `remisión`, `código proveedor`, `descripción`, `cantidad`, `costo unitario`, `existencia física opcional`. Omite filas cuyo primer valor contiene «remision». Agrupa por folio normalizado y asigna proveedor MANUAL al análisis. Los registros nuevos se guardan como costo por pieza; los valores físicos opcionales se utilizan al insertar, mientras que actualizar una partida CSV existente cambia descripción, cantidad y costo sin sobrescribir automáticamente su físico anterior. La importación XML también conserva campos de trabajo no incluidos en su actualización, como la clave final y el conteo físico ya capturados.

### Cálculos y reglas que otra IA debe respetar

La cantidad importada se maneja como piezas facturadas. Si `es_paquete = 1`, la presentación se calcula como:

```text
cajas facturadas = cantidad / piezas_por_paquete
costo de una caja = costo final por pieza × piezas_por_paquete
diferencia física = existencia_lapiz − cantidad de presentación
```

La regla actual de costo considera IVA incluido, tasa explícita y banderas heredadas. Si el costo ya incluye IVA no lo multiplica de nuevo. Si corresponde agregarlo, usa la tasa explícita o 0.16 como respaldo cuando las banderas indican IVA. Proveedor MANUAL o descuento manual activado omiten la adición de IVA; no significa que descompongan un importe ya cargado para quitarle IVA.

El descuento por defecto es **5 %**: aplica automáticamente para PAOLA y MANUAL, para TONY solo cuando el concepto tiene la bandera de descuento, y no aplica automáticamente a OPTIVOSA, MEGAMER o SINDESC. `aplica_descuento_manual` tiene prioridad cuando está definido, tanto para activar como para desactivar. Estas son reglas operativas implementadas, no una inferencia sobre condiciones comerciales reales del proveedor.

`costo_es_por_pieza = 1` significa que `costo_unitario` ya es por pieza. Para datos heredados donde no lo sea y exista paquete válido, se divide por piezas por paquete antes de utilizarlo como costo unitario. Cambiar configuración de empaque puede normalizar y persistir el costo heredado para evitar divisiones repetidas.

```text
costo con IVA = costo capturado o costo capturado × (1 + tasa), según banderas
costo final = costo con IVA × 0.95, si aplica el descuento
costo total del documento = Σ(costo final por pieza × piezas facturadas)
sugerido 20 % = costo final por pieza × 1.20
sugerido 30 % = costo final por pieza × 1.30
ganancia actual = precio de venta actual − costo final por pieza
porcentaje mostrado como margen = ganancia actual / costo final por pieza × 100
```

El último porcentaje es un recargo sobre costo, no margen sobre venta. Las reglas usan redondeos de hasta cuatro decimales para cálculos, dos para importes finales y exportación.

La exportación estándar usa únicamente cantidad facturada convertida a presentación. Si se activa `incluir_fisico`, **suma** `existencia_lapiz` a esa cantidad: no sustituye lo facturado por lo contado. Después agrupa claves repetidas y redondea a dos decimales. La cascada de clave para exportación incluye además `codigo_proveedor` y finalmente `SIN_CLAVE` como respaldos; las claves `FALTANTE` y `DEVOLUCION` se descartan. Este comportamiento debe explicarse con cuidado para evitar que otra IA interprete el físico como reemplazo del inventario.

### Estados y límites observados

- El listado activo incluye `PENDIENTE`, `ENVIADO` y `REVISION`; excluye `FINALIZADO`.
- Una importación nueva crea `PENDIENTE`. El código de este módulo no obliga a recorrer todos los estados intermedios antes de finalizar.
- Costo cero o negativo, empaque inválido y partida rechazada son errores que bloquean finalizar. Falta de clave y falta de físico se presentan en la interfaz como detalles de revisión; no se debe afirmar que el backend exige siempre ambos para finalizar. La finalización filtra errores bloqueantes, no todas las advertencias.
- La edición y finalización se protegen con transacciones y `FOR UPDATE`; no basta que la interfaz hubiese abierto el documento antes de que otra persona lo finalizara.
- La ruta de exportación de Recepciones no impone por sí misma `PENDIENTE`; la exportación desde Historial sí lo impone. No confundir ambas políticas.
- El historial admite notas y exportación solo en `PENDIENTE` para administrador. Recepciones finalizadas son de consulta; no hay reapertura implementada en las rutas revisadas.
- Las sugerencias SICAR y el «aprendizaje» son búsquedas y persistencia de asociaciones; no se observó una llamada a un modelo de IA en este flujo.

### API principal

| Ruta | Uso |
|---|---|
| `GET /api/recepciones` y `GET /api/recepciones/:id` | Lista activa y detalle enriquecido con catálogo/memoria, filtrado por rol. |
| `POST /api/recepciones/preview-upload` y `/upload` | Analizar archivos y posteriormente persistirlos. |
| `GET /api/recepciones/catalogo-exacto?code=…` | Comprueba clave SICAR o código de barras exactos dentro del flujo de recepción. |
| `POST /api/recepciones/actualizar_campo` | Guarda un campo permitido de una partida. |
| `POST /api/recepciones/asignar_proveedor` | Asigna proveedor a la cabecera. |
| `POST /api/recepciones/enviar-a-rectificar` | Marca una partida para rectificación. |
| `POST /api/recepciones/generar_excel` | Devuelve la carga de existencias para SICAR. |
| `POST /api/recepciones/finalizar` | Valida, aprende asociaciones y cierra la remisión. |
| `DELETE /api/recepciones/item/:id` | Elimina una partida de un documento no finalizado, para administrador. |
| `GET /api/historial-recepciones` y `GET /api/historial-recepciones/:id` | Historial con filtros, detalle, notas y bitácora. |
| `POST /api/historial-recepciones/:id/notas` | Guarda una observación mientras el documento está pendiente. |
| `GET /api/historial-recepciones/:id/excel` | Exporta desde historial bajo su política de pendiente/administrador. |

### Ejemplo ficticio

Una factura trae 120 piezas de un artículo a $10 por pieza, costo ya con IVA. Se identifica como TONY sin descuento y se configura caja de 12. El sistema muestra diez cajas, costo final por pieza de $10 y costo de caja de $120. Si se captura físico 9, la diferencia mostrada es −1 caja. La exportación estándar incluye 10; con `incluir_fisico` incluye 19, porque suma el físico. Si la persona necesita otro significado operacional, no debe asumir que el programa ya lo implementa. Al finalizar se conserva la relación entre código de proveedor y clave SICAR para futuras recepciones.

### Qué hay registrado en la base consultada

La consulta de solo lectura encontró **106 remisiones**: 105 `FINALIZADO` y una `PENDIENTE`; **2 280 partidas**, de las cuales 1 953 tienen `estado_item = OK` y 327 `estado_item = REVISION`. Ninguna tenía `revision_pendiente` distinta de cero: los 327 registros clasificados como REVISION no prueban que actualmente haya 327 rechazos pendientes.

`clave_sicar` de las partidas estaba vacía en todos los casos, mientras que **1 570 partidas tenían `clave_final` no vacía**. Por eso leer únicamente `historial_items.clave_sicar` daría una interpretación incorrecta de la vinculación: hay que reproducir la cascada de claves, y una clave no vacía tampoco garantiza por sí sola que sea un producto válido del catálogo, porque existen las claves especiales.

La memoria tenía **1 368 relaciones** hacia **1 163 claves de producto**, 305 marcadas como paquete y dos nombres de proveedor registrados. Existían **5 603 entradas de `recepcion_bitacora` y cero notas**. También convivían registros nuevos con `costo_es_por_pieza = 1` y registros heredados con ese campo `NULL`, de modo que la compatibilidad de costos no es solo una posibilidad teórica. Estos conteos proceden de consultas de solo lectura a las tablas descritas; cambiarán con la operación.

### Evidencia de código

- `routes/recepciones.js:L96`: autorización, lectura, importación, exportación y mutaciones.
- `routes/recepciones.js:L259`: lectura enriquecida de catálogo y memoria, y cascada de claves.
- `routes/recepciones.js:L439`: creación/actualización de cabeceras y persistencia por folio/código.
- `services/recepciones-service.js:L68`: lectura de conceptos XML e IVA; `L141`: columnas CSV; `L203`: límites de carga.
- `services/recepciones-service.js:L279`: edición transaccional y normalización de costo heredado.
- `services/recepciones-service.js:L432`: validación de cierre; `L495`: exportación; `L519`: aprendizaje; `L543`: finalización.
- `services/reception-rules.js:L55`: proveedor y reglas de descuento; `L126`: cálculo de costo; `L204`: validaciones.
- `services/reception-access-policy.js:L1`: campos y respuesta permitidos a empleado.
- `routes/historial-recepciones.js:L60`: filtros; `L113`: permisos del historial; `L437`: detalle y auditoría.
- `frontend/src/features/recepciones/receptionCalculations.js:L23`: presentación; `L67`: costos; `L100`: sugerencias; `L199`: diferencia física.
- `frontend/src/pages/Recepciones.jsx:L473`: cierre; `L590`: exportación; `L902`: creación de aviso de precio.
- `database/migrations/003_reception_history_audit.js:L7`, `004_reception_xml_vat_persistence.js` y `007_reception_unit_cost_persistence.js`: evolución de datos.

## 8. Clientes

### Qué hace

Mantiene un directorio de clientes con sus datos de contacto y permite atribuirles tickets de compra. El operador busca una ficha, registra folio e importe y continúa con la siguiente venta. Para administración muestra historial de compras, total gastado, ticket promedio, evolución mensual, sucursal de origen y ranking de compradores.

El módulo guarda sus datos en la base de la instalación local y puede sincronizarlos con una central y otras sucursales. No se identificó una integración que lea automáticamente tickets de SICAR, registre cobros, genere comprobantes fiscales, descuente existencias o detalle productos vendidos en Inventario/Bodega. El registro ordinario consiste en **un importe por ticket**, con una nota opcional; no un carrito de venta ni una tabla de renglones de productos.

### Usuarios y permisos

- Todo usuario autenticado con permiso `clientes` puede consultar el directorio y la ficha básica, dar de alta y editar clientes, desactivarlos y registrar compras.
- Solo administrador puede consultar historial de compras, estadísticas/ranking/análisis y datos administrativos de origen/creación. La API devuelve al empleado únicamente `id`, `nombre`, `telefono`, `correo`, `notas`, `activo` y `version` para las fichas.
- Solo administrador puede eliminar una ficha del directorio. «Eliminar» conserva los registros y añade una marca de eliminación para sincronización; no ejecuta un borrado físico del cliente y sus compras.
- Configurar central/sucursal, generar códigos de vínculo y emparejar PCs requiere `clientes-configuracion`, módulo reservado a administrador.
- El autorizador general admite acceso por módulo; `read` y `write` no son permisos asignados independientemente en el esquema observado. Las restricciones concretas anteriores se añaden en las rutas.

### Datos registrados y uso exacto

| Tabla | Datos relevantes | Para qué los usa |
|---|---|---|
| `clientes` | `id` UUID, `origen_sucursal_id`, `nombre`, `telefono`, `correo`, `notas`, `activo`, `version`, `creado_en`, `actualizado_en` | Directorio local, búsqueda por nombre/teléfono/correo, selección de ficha y control de cambios por versión. La sucursal de origen se conserva aunque otras PCs editen la ficha. |
| `cliente_compras` | UUID de compra, `cliente_id`, `sucursal_id`, `folio_ticket`, `total`, `detalle` JSON, `fecha_compra`, `version`, marcas de creación/actualización | Historial y agregados por cliente, periodo y sucursal. El campo `detalle` acepta JSON; la pantalla normal envía `{ "nota": "…" }` si se captura una nota. |
| `cliente_operaciones_sync` | UUID de operación, `cursor_local`, sucursal, entidad, identificador de entidad, tipo de operación, payload JSON, versión, estado, intentos/error y fecha sincronizada | Cola persistente de cambios locales, registro de operaciones recibidas, acuses e idempotencia. También conserva el marcador `_eliminado` que oculta permanentemente fichas eliminadas. |
| `cliente_bitacora` | Sucursal, usuario, entidad, acción, detalle JSON y fecha | Trazabilidad local de creación/edición/desactivación/eliminación/compra. Para edición almacena anterior y actual. Se utiliza también para identificar quién dio de alta la ficha. |
| `cliente_conflictos` | Entidad, identificador, payload local y remoto, estado, resolución y fechas | Guarda una divergencia de versiones sin sobrescribir ciegamente la ficha local. En las rutas e interfaz revisadas se muestran contadores; no se encontró un flujo completo para resolver esos conflictos. |
| `sucursales` | UUID, nombre, rol del nodo, identidad pública, credencial, cursores de envío/recepción, última sincronización, activo | Identifica origen de clientes y compras y mantiene la relación de nodos vinculados. |
| `cliente_configuracion` | Única configuración de alcance local, sucursal, rol central/sucursal, huella de central y material de identidad | Decide cómo opera esta PC y permite firmar y validar intercambios. Los valores privados y credenciales no deben copiarse a documentación destinada a otra IA. |
| `usuarios` | Identidad del usuario que originó la creación | Enriquece la ficha administrativa con «registrado por». Para altas recibidas por sincronización existe respaldo del nombre en `_registro.nombre` dentro de la operación. |

Los identificadores UUID se generan localmente: una sucursal no necesita pedir al servidor central el siguiente número para registrar una nueva ficha o compra. La información se relaciona por UUID de cliente/sucursal, no por el nombre del cliente.

### Flujo habitual en la pantalla

1. Si falta configuración de esta PC, se informa que debe definirse si opera como Central o Sucursal. Las mutaciones requieren una sucursal local configurada.
2. El usuario busca nombre, teléfono o correo en el directorio local. Puede filtrar activos, inactivos o todos y recorrer páginas. La API devuelve 25 registros por defecto y limita a 100 por página.
3. Abre una ficha o crea una nueva. El nombre es obligatorio; teléfono, correo y notas son opcionales. Las actualizaciones conservan los datos no enviados y aumentan `version`.
4. En «Captura rápida», escribe folio e importe. Enter en folio pasa al importe; Enter en importe guarda; también existe Ctrl/Cmd+Enter. Puede agregar una nota. La interfaz evita envíos simultáneos, conserva la captura si falla y limpia tras confirmar guardado.
5. La API valida que el cliente exista, siga visible y esté activo; guarda compra, operación pendiente y bitácora en una misma transacción. Si falla, revierte todo.
6. Tras guardar, la interfaz invalida las consultas de ficha, compras, ranking, análisis y estado de sincronización para mostrar resultados actualizados.
7. Un administrador puede abrir historial/estadísticas y comparar meses. El usuario operativo no recibe esos datos administrativos por las rutas restringidas.
8. El servicio de fondo intenta intercambiar operaciones con la central. Si se pierde acceso a la central, los cambios permanecen en la base local y se enviarán cuando regrese la conexión.

### Reglas de captura y consistencia

- Nombre: obligatorio, hasta 180 caracteres. Teléfono: hasta 40. Correo: hasta 254, validado de forma básica y normalizado a minúsculas. Notas: hasta 65 535 caracteres.
- Folio: hasta 100 caracteres. La interfaz de captura rápida lo exige; la API permite `NULL` para usos de integración. El índice único `sucursal_id + folio_ticket` impide registrar el mismo folio dos veces en la misma sucursal; el mismo texto puede existir en sucursales distintas. Un folio ausente no ofrece esa protección de duplicados.
- Importe: número finito de 0 a 999 999 999 999.99, redondeado a dos decimales. El total cero está permitido; no representa automáticamente cancelación o devolución.
- Una compra nueva solo puede asociarse a un cliente activo. No se expone en las rutas revisadas una operación para corregir/eliminar compras o emitir devoluciones.
- La fecha de compra se almacena en UTC con milisegundos. Si no se envía, usa el momento del registro. Si se envía, exige ISO UTC con `Z` y fecha real. La captura rápida ordinaria no pide fecha: registra el ticket del momento.
- El filtro de mes usa `AAAA-MM` y límites exactos del calendario de **America/Mexico_City**, convertidos a UTC, con inicio incluido y fin excluido. No debe agruparse simplemente por el mes UTC si se quiere reproducir la interfaz.
- Desactivar cambia `activo = 0`, incrementa versión y conserva compras. La API revisada no expone una acción explícita de reactivación.
- Eliminar también desactiva e incrementa versión, pero publica `_eliminado: true` en el payload de sincronización. Las consultas usan `NOT EXISTS` sobre esa marca para excluir la ficha incluso de «todos»; volver a editar otras columnas no la restaura.
- Las mutaciones bloquean las filas necesarias y registran cola y auditoría dentro de la misma transacción.

### Cómo produce las estadísticas

Los números se calculan de `cliente_compras`; no son estimaciones del texto de notas ni de las existencias de productos.

```text
número de compras = COUNT(*) de tickets vinculados
total gastado = SUM(total)
ticket promedio = AVG(total), o suma de importes / número de tickets
última compra = MAX(fecha_compra)
clientes con compras = COUNT(DISTINCT cliente_id), según filtros
```

La ficha administrativa calcula estos datos para un cliente, opcionalmente en un mes. El ranking incluye únicamente clientes con al menos una compra dentro del periodo filtrado, ordenados por total gastado descendente, después número de compras descendente, nombre e ID. «Mejor comprador» significa mayor importe registrado, no mayor utilidad, frecuencia normalizada o saldo de crédito.

El resumen del ranking combina las compras de todos los clientes filtrados; su ticket promedio es el promedio por ticket, no el promedio simple de los promedios de cada cliente. El análisis mensual construye meses desde la primera compra visible hasta el mes actual o el de la última compra futura, rellena meses sin compras con ceros y admite filtro de cliente, búsqueda y estado activo. El límite de seguridad del rango es 200 años. Desactivados pueden incluirse según filtro; eliminados se excluyen.

### Cómo funciona la sincronización

La sincronización es un protocolo propio entre PCs que tienen este sistema y una BD local. Central/sucursal son **roles de nodo** y no equivalen al rol admin/empleado de los usuarios.

1. Una PC se configura como central o sucursal y crea/persiste su identidad. La central ofrece un código de vínculo; la sucursal la descubre y comprueba su huella antes de vincularse.
2. Cada alta, edición, desactivación o compra crea una operación UUID en `cliente_operaciones_sync` con estado `pendiente`, entidad (`cliente` o `compra`), payload, versión y cursor local.
3. La sucursal prepara un lote ordenado de operaciones pendientes y añade su último cursor recibido. El valor normal es 100 operaciones por lote; la implementación admite hasta 500 al configurar el servicio y limita un sobre de sincronización a 1 000 000 bytes.
4. Se firma un JSON canónico con Ed25519. El receptor valida firma, versión/tipo de mensaje, identidad/credencial y antigüedad; el desfase permitido por defecto es cinco minutos. La sucursal comprueba que la respuesta corresponde al mismo request y a la central vinculada.
5. La central aplica entradas, devuelve acuses y operaciones posteriores al cursor de la sucursal. La recepción guarda la operación por UUID: recibirla otra vez no duplica la entidad.
6. Solo marca enviadas como `sincronizado` cuando recibe acuses válidos de operaciones que efectivamente incluyó en el lote; actualiza cursores y entidad recibida de forma transaccional.
7. Si la versión local no coincide con la versión base esperada y el contenido difiere, guarda un registro en `cliente_conflictos` y conserva la entidad local. Si la operación quiere cambiar la sucursal de origen de una ficha, la rechaza.
8. El ciclo normal es cada 15 segundos. Ante fallas utiliza reintentos de 1 segundo con duplicación hasta 60 segundos. La UI informa central activa, sincronización activa, sin vínculo o sin conexión, además de pendientes y conflictos.

El acceso de red de los endpoints de intercambio se restringe a loopback, subred local o direcciones Tailscale admitidas. Las peticiones de intercambio se autentican mediante sobres firmados y credenciales de nodo; las acciones administrativas de configuración usan sesión de usuario administrador. No se debe documentar la sincronización como un endpoint público sin autenticación porque algunas rutas no usan el middleware JWT habitual.

«Offline» aquí significa que **la central está inaccesible pero la aplicación y la BD de esta instalación siguen disponibles**. No se encontró en este módulo una cola IndexedDB/service worker que permita guardar clientes o tickets si el navegador no puede comunicarse con su servidor local. Esa capacidad es distinta del modo offline específico de Inventario.

El mismo transporte de clientes puede incluir un bloque `priceSync` para avisos de precio. Esto reutiliza identidad, conexión y ciclo de sincronización; no implica que clientes, catálogo y todas las tablas del sistema se repliquen juntas automáticamente.

### API principal

| Ruta | Uso / restricción |
|---|---|
| `GET /api/clientes` | Directorio con `pagina`, `limite`, `buscar`, `activo`. |
| `POST /api/clientes` y `PUT /api/clientes/:id` | Crear/editar ficha. |
| `GET /api/clientes/:id` | Ficha filtrada por rol; administrador recibe estadísticas y origen. |
| `POST /api/clientes/:id/compras` | Registra ticket local con total, folio y detalle/fecha opcionales. |
| `GET /api/clientes/:id/compras` | Historial paginado, solo administrador. |
| `POST /api/clientes/:id/desactivar` | Desactiva sin borrar compras. |
| `DELETE /api/clientes/:id` | Marca eliminación distribuida, solo administrador. |
| `GET /api/clientes/ranking` y `/analisis` | Ranking y evolución mensual, solo administrador. |
| `GET /api/clientes-sync/estado` o `/status` | Rol de instalación, vínculo, pendientes, conflictos, centrales detectadas. |
| `PUT /api/clientes-sync/configuracion` | Define rol/nombre del nodo y reinicia servicios de descubrimiento/sincronización. |
| `POST /api/clientes-sync/codigo-vinculo`, `/emparejar`, `/descubrir` | Gestión administrativa del vínculo de PCs. |
| `GET /api/clientes-sync/anuncio`, `POST /vincular`, `POST /sincronizar` | Descubrimiento e intercambio entre nodos bajo restricciones de red y protocolo firmado. |

### Ejemplo ficticio

Una sucursal da de alta «Cliente de ejemplo» y registra dos tickets de $100 y $300. La ficha administrativa muestra dos compras, $400 gastados y $200 de ticket promedio. La central está apagada, por lo que las tres operaciones quedan pendientes localmente; el usuario puede continuar si su servidor y BD locales funcionan. Al volver la central, la sucursal envía las operaciones y procesa los acuses. Repetir un lote ya recibido no crea otros dos tickets porque sus operaciones tienen UUID. Registrar manualmente otra compra con el mismo folio en la misma sucursal genera conflicto de folio, no otra compra.

### Qué hay registrado en la base consultada

La lectura encontró **79 filas de clientes: 76 activas y tres inactivas**. Son conteos físicos de tabla; no deben equipararse sin revisar `_eliminado` al total visible en el directorio. Todos tienen teléfono registrado; hay un correo y dos notas entre los registros inactivos. Se omiten nombres, teléfonos, correos y notas concretos porque no hacen falta para explicar el funcionamiento.

Hay **127 tickets**, asociados con **61 UUID de cliente** y **tres UUID de sucursal**, por un importe registrado total de **$163 042.15**; 124 tienen folio. Ese importe corresponde al agregado bruto de compras consultadas, no necesariamente al resumen de un ranking con filtros de mes, estado y visibilidad. Las tres compras sin folio son compatibles con la API histórica que lo permite, aunque la captura rápida actual lo exige.

Las **229 operaciones** de sincronización estaban marcadas `sincronizado`: 79 altas de clientes, 18 ediciones, cinco operaciones de desactivación y 127 altas de compras. Las cinco desactivaciones no equivalen a cinco clientes actualmente inactivos: son eventos y pueden incluir eliminación lógica. Había **cero conflictos** y **53 registros de bitácora local**. El volumen de cola/bitácora no tiene por qué coincidir, puesto que las operaciones recibidas y la auditoría de acciones locales son registros distintos.

La configuración local indica rol **sucursal** y existen dos filas activas en `sucursales`, una central y una sucursal. El hecho de que las compras referencien tres UUID de sucursal no demuestra tres nodos actualmente vinculados o conectados. Tampoco que una operación esté marcada sincronizada prueba conectividad en el instante presente. Estos agregados proceden de consultas de solo lectura a las tablas descritas.

### Evidencia de código

- `routes/clientes.js:L7`: filtrado de campos por usuario; `L18`: rutas y restricciones de administración.
- `services/clientes-service.js:L17`: validaciones de identidad y texto; `L64`: importes; `L83`: fecha UTC.
- `services/clientes-service.js:L148`: exclusión por eliminación distribuida; `L167`: calendario Mexico City.
- `services/clientes-service.js:L247`: cola y bitácora transaccionales; `L284`: directorio; `L325`: ranking.
- `services/clientes-service.js:L399`: análisis mensual; `L449`: detalle administrativo y creador.
- `services/clientes-service.js:L557`: altas; `L597`: edición; `L640`: desactivación; `L677`: eliminación lógica; `L722`: compras.
- `database/migrations/005_clients_lan_sync.js:L7`: tablas y unicidad de folio por sucursal.
- `services/client-sync-service.js:L38`: JSON canónico/firma; `L83`: verificación; `L692`: idempotencia/conflictos.
- `services/client-sync-service.js:L740`: parámetros de lotes y reintentos; `L1255`: envío, recepción y acuses; `L1406`: ciclo de fondo.
- `routes/clientes-sync.js:L12`: límite LAN/Tailscale; `L40`: configuración; `L65`: estado; `L120`: intercambio entre nodos.
- `frontend/src/features/clientes/CapturaVenta.jsx:L10`: captura manual de folio e importe y nota opcional.
- `frontend/src/pages/Clientes.jsx:L77`: mensajes de sincronización; `L250`: información administrativa; `L420`: flujo principal.

## 9. Cómo se conectan los seis módulos

### 9.1 Qué comparte cada flujo y qué efectos produce

| Origen de la acción | Qué consulta o reutiliza | Qué cambia directamente | Resultado externo o límite |
|---|---|---|---|
| Capturar un empaque o consumo | Catálogo, configuración de cajas, variantes y memoria de proveedor | Vínculo/configuración cuando corresponde e historial de captura | Requiere revisión/exportación para preparar ajustes de SICAR; no registra una compra de cliente. |
| Crear una jornada de Inventario | Filas actuales del catálogo | Copia histórica en partidas, asignaciones y conteos de la jornada | Cambios posteriores del catálogo no reemplazan automáticamente la referencia de esa jornada. |
| Validar o exportar un conteo | Partidas, versiones, responsables y aprobaciones | Estado de validación y, en lote nuevo, versión exportada | No aplica automáticamente cantidades a Bodega, catálogo o SICAR. |
| Eliminar un producto en cero desde Inventario | Conteo confirmado, existencia actual del catálogo, jornadas posteriores y registros/movimientos de Bodega | Elimina explícitamente la fila permitida de `cat_productos` y registra el evento | Es una excepción concreta a la independencia de las existencias; no ordena la eliminación en SICAR. |
| Guardar un ajuste o salida de Bodega | Catálogo y saldo vigente del almacén | `bodega_inventario` y su historial | Su saldo no se suma ni resta de forma automática a la existencia del catálogo. |
| Revisar/finalizar una recepción | Catálogo, factura/remisión y relaciones conocidas del proveedor | Partidas, revisión, bitácora y memoria de proveedor; estado final de la remisión | La exportación entrega un archivo para SICAR; no da entrada automática a Bodega. |
| Crear o confirmar un aviso | Partida de recepción, identidad del nodo y destinatarios | Aviso, confirmación y cola/eventos de sincronización | El cambio de precio y las etiquetas son acciones manuales de cada sucursal. |
| Registrar un cliente o compra | Identidad local del nodo, datos del cliente y ticket | Cliente/compra, bitácora y operación persistente de sincronización | No genera partidas vendidas, cobros ni ajustes de stock. |
| Sincronizar Clientes y Avisos | Confianza entre nodos, firmas, cursores y operaciones pendientes | Réplicas y acuses del subcanal correspondiente | Compartir el transporte no convierte Catálogo, Bodega o Inventario en bases sincronizadas por ese protocolo. |

### 9.2 Ejemplo conjunto ficticio

1. Se importa a Catálogo el reporte de SICAR. Una clave tiene 40 unidades de referencia y presentación de pieza.
2. Llega una factura por 5 paquetes de 12. Recepciones reconoce o vincula el código del proveedor, calcula las piezas/costos y permite documentar discrepancias físicas. Su archivo final se importa a SICAR mediante una operación posterior.
3. El administrador anuncia un aumento del precio de venta de 10.00 a 12.00 para esa partida. Cada destinataria ve el aviso, cambia manualmente su precio/etiqueta y confirma en la aplicación.
4. El operador utiliza Captura Inteligente para convertir empaques mediante un vínculo de factor 12. Se conserva el historial y se prepara el ajuste de cajas/piezas al exportarlo; no se registra automáticamente una venta a un cliente.
5. Si parte de la mercancía se guarda en Bodega, se registra allí su saldo y ubicación con una acción propia. Recibir la factura no crea ese saldo por sí mismo.
6. En una jornada de Inventario, el empleado cuenta lo asignado y el administrador revisa la diferencia contra la instantánea de referencia de la jornada. Su archivo de conteos constituye otra salida operativa.
7. Al atender a un cliente, se asocia manualmente su ticket e importe a su ficha. El registro alimenta el historial y estadísticas de Clientes y se sincroniza cuando el enlace lo permite.

Los números anteriores son ficticios. El ejemplo no implica que todas estas acciones sean obligatorias ni que deba importarse más de un archivo para la misma operación real: cada archivo tiene una finalidad diferente y una aplicación externa debe evitar duplicar movimientos.

## 10. Cómo interpretar los registros de esta instalación

Los datos observados muestran uso real de la memoria de empaques y proveedor, recepciones finalizadas, clientes con compras y avisos pendientes de confirmar. Sin embargo, conviene conservar estas distinciones al responder preguntas sobre la operación:

- **Datos locales y realidad externa:** un valor de catálogo no verifica la existencia física ni la información vigente de SICAR. Un archivo exportado no prueba su importación.
- **Histórico y estado actual:** remisiones finalizadas pueden conservar etiquetas históricas de revisión; una columna de revisión de una partida no sustituye al estado de su cabecera. Para saber si una remisión está activa hay que revisar `historial_remisiones.estado`.
- **Marca y validación efectiva:** en Inventario la aprobación de un producto depende del conteo vigente y de que no haya reconteo pendiente, además de las señales de aprobación. `validado_por` o `exportado_version` aislados no describen todo su estado.
- **Transmisión y trabajo confirmado:** las 6 operaciones de Avisos marcadas sincronizadas no contradicen que sus 21 destinos sigan pendientes. Una cosa es intercambiar el aviso y otra realizar/confirmar el cambio de precio.
- **Topología e historia:** las compras contienen 3 identificadores de sucursal de origen, mientras que la tabla local `sucursales` contiene 2 filas activas. No permite afirmar que actualmente haya tres nodos conectados; puede haber identidades históricas que no estén en el listado local actual.
- **Disponibilidad de red:** la configuración y los acuses persistidos no demuestran que Central esté disponible en este instante. Esta revisión no forzó una sincronización ni realizó llamadas a instalaciones remotas.
- **Capacidades aún sin registros:** no se encontraron fotos de Inventario, notas de Recepciones ni conflictos de Clientes. Esas funciones sí tienen implementación y tablas.
- **Alcance de la lectura:** se consultó esta base local, no todas las bases de cada sucursal. El documento no es un volcado de información personal ni un catálogo completo de todas las filas.

## 11. Guía de uso para otra IA

Para explicar o ampliar el sistema a partir de este documento:

1. Identifica primero el módulo y el significado específico de sus cantidades. No intercambies «existencia de catálogo», «saldo de Bodega», «piezas sueltas de una captura» y «cantidad de conteo».
2. Trata claves SICAR, códigos de barras, códigos de proveedor y UUID como identificadores de texto. No conviertas códigos a números ni elimines ceros iniciales.
3. Diferencia acciones de usuario, escrituras locales, generación de archivos, sincronización de nodos y aplicación externa en SICAR.
4. Conserva las restricciones de rol, propietario, estado y versión descritas. Una pantalla visible o un permiso general de módulo no garantiza poder ejecutar cada operación.
5. Usa las cifras verificadas como referencia de la instalación durante esta revisión; no como límites ni constantes del negocio.
6. Si se pide una modificación, identifica el servicio y las tablas de ese flujo y revisa el código vigente. Este documento explica la implementación observada; no sustituye una comprobación de cambios posteriores.

## 12. Fuentes, método y límites de verificación

### 12.1 Uso efectivo de Graphify

Se reutilizó `graphify-out/graph.json`, con **2,668 nodos y 5,174 relaciones**. Su reporte corresponde al **9 de noviembre de 2026** y al commit `f2b4974b`. El repositorio tiene el mismo HEAD abreviado, pero contiene modificaciones locales posteriores, especialmente en Inventario; por eso el grafo sirvió para localizar fuentes y las afirmaciones operativas se contrastaron con los archivos actuales.

Se generó/consultó el vocabulario del grafo y se expandió la búsqueda general con términos presentes en él: `captura`, `inteligente`, `inventario`, `bodega`, `avisos`, `precios`, `recepciones`, `clientes`, `datos`, `database`, `sicar` y `sync`. Se ejecutaron consultas por esos módulos y se revisaron las lecciones guardadas de Graphify.

La consulta general recorrió 411 nodos y limitó la salida por presupuesto; las búsquedas específicas y la lectura de las fuentes cubrieron el detalle de cada módulo. La búsqueda de un camino entre `Recepciones()` y `syncOnce()` no encontró un camino utilizable en el grafo, con advertencia de nombre ambiguo. La relación entre Avisos y el transporte de Clientes se verificó directamente en `services/client-sync-service.js`, sin inventar una arista del grafo.

El reporte existente declara 96% de relaciones extraídas y 4% inferidas, con costo registrado de 0 tokens de entrada y 0 de salida para su construcción. Esta revisión utilizó consultas locales; no reconstruyó el grafo ni ejecutó extracción semántica remota.

### 12.2 Código y esquema actual

Además de las evidencias indicadas en cada módulo, se revisaron las siguientes fuentes comunes:

- `app.js`: montaje de las rutas `/api/...` y servicios compartidos.
- `frontend/src/App.jsx:91`: rutas de las pantallas y protección por módulo.
- `frontend/src/components/layout/navigation.js:7`: nombres visibles, incluida «Recepción (Activos)».
- `frontend/src/auth/permissions.js:1` y `middleware/authorize.js:28`: autorización general y correspondencia de Avisos con Recepciones.
- `middleware/auth.js:1` y `frontend/src/lib/api.js:1`: autenticación y transporte de la sesión.
- `routes/catalogo.js:68` y `services/catalog-import.js:105`: importación administrativa y actualización del catálogo local.
- `config/database-config.js:27` y `config/database.js:1`: selección de la base local y acceso mediante pool.
- `database/migrations/005_clients_lan_sync.js`, `006_price_notices.js` y `008_inventory_counts.js` a `012_inventory_count_validation.js`: evolución de las estructuras relevantes.

La base instalada registra **12 migraciones Node**. También conserva esquemas y datos heredados. Los archivos SQL de instalación históricos no siempre coinciden con los tipos y claves de las tablas existentes; para los detalles de la instalación se consultó `information_schema.COLUMNS`.

### 12.3 Lectura de datos y validación del documento

Se realizaron exclusivamente consultas `SELECT` de esquema, conteos, agrupaciones y unas muestras de productos, dentro de transacciones configuradas como **READ ONLY**, cerradas con `ROLLBACK`. No se inició el servidor, no se ejecutaron migraciones y no se cambiaron datos operativos. No se copian contraseñas, tokens, claves privadas, teléfonos, correos ni nombres de clientes/usuarios.

Los nombres y tipos de columnas se contrastaron con el esquema instalado. Los conteos generales y las agrupaciones se obtuvieron en transacciones consecutivas de solo lectura; no constituyen un respaldo global atómico de toda la operación.

La verificación consiste en lectura de código, contraste del esquema y consultas reales. No constituye una prueba nueva de extremo a extremo del navegador, una prueba de importación en SICAR ni una comprobación de conectividad con la Central.
