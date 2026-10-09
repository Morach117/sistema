# Avisos de precios entre sucursales

En Recepciones, el administrador abre una factura y elige **Avisar aumento de precio** en el artículo. Indica el precio de venta anterior, el nuevo y una nota opcional. El artículo debe tener una clave SICAR asignada o un código de barras reconocido en el catálogo. Los avisos registran aumentos de precio de venta, separados del costo de compra.

**Avisos de precios** aparece en el menú de operación para administradores y empleados con permiso de Recepciones. Cada aviso muestra producto, folio de recepción, precio anterior/nuevo y el estado de cada sucursal. La búsqueda y los filtros permiten revisar avisos pendientes y confirmados en todas las sucursales.

Cada sucursal cambia el precio en SICAR y sus etiquetas. Después elige **Confirmar cambio en mi sucursal** y **Ya cambié el precio**. La confirmación registra usuario y fecha; una instalación solamente puede confirmar su propia sucursal. Emitir o recibir un aviso no confirma que el precio se haya cambiado.

El dashboard muestra los avisos recientes, sucursales pendientes y confirmadas, responsables y fechas. Sus contadores abarcan todos los avisos, aunque la lista tenga varias páginas.

## Vinculación y actualización

La Central y todas las sucursales participantes deben ejecutar una versión que incluya este módulo. Se reutilizan las identidades y vínculos configurados en **Configuración de Clientes**, con el descubrimiento LAN/Tailscale existente. No se requieren nuevos códigos de vinculación para instalaciones que ya están enlazadas.

La migración `006_price_notices` crea las tablas del módulo y un cursor independiente. El arranque del servidor aplica las migraciones pendientes. Para aplicar manualmente con respaldo y verificación de que el catálogo no cambia:

```powershell
npm run migrate
npm --prefix frontend run build
npm run pm2:restart
```

Esta implementación cambia el seguimiento de los precios; la modificación del precio en SICAR sigue siendo manual.

## Conexión y destinatarios

Los avisos y confirmaciones se guardan antes de enviarlos. La sucursal muestra **Pendiente de sincronizar con la Central** mientras espera el acuse. La sincronización existente intenta enviar los pendientes y recibir los cambios cada 15 segundos cuando hay conexión, con reintentos progresivos tras fallos. Los lotes se limitan por cantidad y tamaño. Una respuesta perdida se puede repetir sin crear duplicados ni perder confirmaciones.

La Central asigna como destinatarias la instalación central y las sucursales activas vinculadas al recibir o crear el aviso. Un aviso creado sin conexión empieza con el origen y se expande al llegar a la Central. Las nuevas sucursales reciben el historial; no se agregan retroactivamente como destinatarias de avisos anteriores. Los destinatarios ya registrados se conservan como historial aunque cambie posteriormente la vinculación.

Una Central con una versión anterior no procesa el subcanal de precios. La sucursal conserva los avisos pendientes hasta que se actualice la Central.

## Validación realizada

Se verificaron permisos, aumentos y decimales, idempotencia, paginación, firmas, acuses, cursores, límites UTF-8 y persistencia de confirmaciones. Una prueba aislada en MariaDB creó una Central y dos sucursales, distribuyó avisos y confirmaciones y simuló pérdida de respuesta tras rotar una credencial. También se comprobó que los precios del catálogo permanecieran iguales.

La interfaz se revisó en escritorio y móvil, en temas claro y oscuro, incluyendo el diálogo de confirmación y el dashboard. Estas pruebas no implican que la actualización ya esté instalada en las otras computadoras.
