# Revisión de conexiones, sesiones y recepciones

Fecha: 8 de octubre de 2026, horario de Ciudad de México.

## Resultado y alcance

Se revisaron el código, las pruebas y la conexión real de esta sucursal con su Central. Los cambios se aplicaron a esta instalación local; la Central y las demás sucursales deben recibir la misma actualización. La búsqueda ampliada requiere que las instalaciones que responden también estén actualizadas.

Valoración: seguridad intermedia para una red privada administrada. Hay firmas Ed25519, identidad de Central fijada, credenciales de sucursal, límites de red, permisos por módulo y controles de repetición. No es una certificación ni una prueba de penetración completa. El cifrado remoto depende de Tailscale y el HTTP de la LAN continúa sin cifrar.

## Fallas corregidas

| Hallazgo | Efecto | Corrección |
| --- | --- | --- |
| Alta automática sin código de autorización | Un equipo de la red podía registrarse con una clave propia y obtener acceso compartido | El primer vínculo exige código firmado vigente, generado por un administrador de la Central; se eliminó el alta automática |
| Repetición de una solicitud de alta | Podía reemplazar una credencial renovada e interrumpir la sincronización | Se conserva la credencial vigente de la misma sucursal y clave |
| Redirecciones HTTP e IPv4 ambiguas | Una dirección inicialmente privada podía terminar fuera del destino permitido | Se rechazan redirecciones y direcciones IPv4 no canónicas |
| Dirección anterior de la Central retenida tras fallos | La sucursal podía seguir intentando una dirección obsoleta hasta reiniciar | Redescubrimiento después de fallos, recarga de identidad LAN y caducidad de candidatos Tailscale |
| Secreto JWT seguro resuelto pero no usado | Una instalación con secreto configurado débil podía seguir firmando con ese valor | Firma y validación reciben el secreto efectivo por instancia de aplicación |
| Sesión existente ignorada en `/login` | Abrir la dirección de acceso en otra pestaña parecía cerrar la sesión | Restauración de sesión, eventos de almacenamiento entre pestañas, limpieza de caché y estado al cambiar cuenta; un 401 antiguo no borra una sesión nueva |

Las respuestas API incluyen `Cache-Control: no-store`. Se agregaron cabeceras para limitar interpretación de contenido, enmarcado y envío de referencias.

## Recepciones

La consulta entre sucursales busca código SICAR, barras y relaciones guardadas de código proveedor. Si no hay coincidencia exacta, busca palabras del nombre. Hay un campo manual y hasta 10 candidatos por sucursal, con descripción y selección explícita. Los precios siguen disponibles únicamente para administradores. Una sucursal que no responde permite obtener resultados de las demás.

El costo capturado se indica por pieza. Al marcar caja, el costo de presentación se calcula automáticamente: $10 por pieza × 12 piezas = $120 por caja. El neto usa las reglas existentes de IVA y descuento una sola vez; por ejemplo, con 5% de descuento el neto de esa caja es $114. Las referencias de compra y margen usan el costo de la presentación elegida.

La migración `007_reception_unit_cost_persistence` agrega `costo_es_por_pieza` nullable sin reescribir importes históricos. Nuevas importaciones y ediciones explícitas de costo usan la marca de pieza. Las filas antiguas sin marca conservan la convención anterior de costo por presentación; el editor convierte ese valor para mostrarlo por pieza. Si una captura antigua ya estaba por pieza, debe verificarse y corregirse explícitamente: el dato anterior no permite distinguir ambos casos automáticamente.

Cambiar caja o piezas por caja normaliza la base de costo dentro de la misma transacción y deja bitácora. El empleado puede cambiar presentación sin recibir costos ni intentar una edición de costo no autorizada. La normalización respeta los centavos disponibles en la columna actual. El historial y la evolución distinguen la base nueva de la anterior para evitar divisiones duplicadas.

## Comprobaciones

- Pruebas backend funcionales: 506 aprobadas, sin errores, excluyendo el archivo de empaquetado sin Internet.
- Ejecución final completa del frontend: 245 pruebas aprobadas en 25 archivos, sin errores.
- Pruebas focalizadas finales de Clientes, Recepciones, cálculos e Historial: 85 aprobadas.
- Lint y compilación frontend aprobados. Quedan dos advertencias previas en `button.jsx` y `AdminTraspasos.jsx`.
- La prueba de empaquetado sin Internet falló durante descarga npm con `ERR_SSL_CIPHER_OPERATION_FAILED`; esa verificación de distribución no quedó aprobada. Su repetición se detuvo y no se relajó TLS ni se modificó la prueba.
- SELECT reales del catálogo local confirmaron búsqueda por barras, nombre y relación de proveedor.
- GET real del anuncio de la Central en Tailscale: firma e identidad coinciden con la identidad fijada local.
- Consulta real firmada del catálogo: respuesta y correlación válidas; cero coincidencias para el código local de muestra. Esto verifica el canal autenticado, sin afirmar que los catálogos coincidan.
- La comprobación remota no ejecutó vínculo, sincronización ni escrituras. No se inspeccionaron las ACL del servicio Tailscale.
- Migración local aplicada mediante `npm run migrate`, con respaldo completo verificado y comprobación de que el catálogo no cambió. Respaldo local: `backups/backup_importador_papeleria_2026-10-09T01-02-20-791Z.sql` (nombre en UTC).
- Servicio local reiniciado; `/health` devuelve listo, la consulta de catálogo sin sesión devuelve 401 y las cabeceras nuevas están activas.

## Límites que permanecen

- Aplicar estos cambios también a la Central es necesario para cerrar allí el alta sin código. Las sucursales que ya estaban registradas deben revisarse; esta actualización no borra vínculos existentes.
- Las firmas protegen identidad e integridad, pero no ocultan datos enviados por HTTP en LAN. [Tailscale cifra el tráfico de su red con WireGuard](https://tailscale.com/docs/concepts/tailscale-encryption); sus [reglas de acceso](https://tailscale.com/docs/features/access-control) deben limitar equipos y puertos necesarios.
- Una sucursal autorizada es un nodo confiable con acceso a los datos compartidos. Un nodo comprometido debe desactivarse; renovar su credencial no equivale a revocarlo.
- Los JWT duran 12 horas y los cambios de usuario/permisos no revocan inmediatamente los tokens emitidos. El token permanece en `localStorage`, por lo que un ataque de scripts en el navegador podría leerlo. [OWASP recomienda proteger el almacenamiento y el ciclo de vida de la sesión](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- La sesión entre pestañas requiere el mismo protocolo, host y puerto. `localhost`, una IP y otro dominio constituyen orígenes distintos.
- Las referencias de precio del detalle todavía usan coincidencias de varios identificadores y agregados del catálogo; identificadores contradictorios requieren revisión del producto seleccionado.
