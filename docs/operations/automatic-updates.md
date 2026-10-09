# Actualizaciones automáticas al iniciar

Al arrancar el servidor, el sistema espera 10 segundos después de abrir el puerto HTTP y comprueba si existe una versión nueva. Hace una sola comprobación por arranque; abrir el navegador o iniciar sesión no dispara otra. La búsqueda y la preparación se ejecutan en segundo plano, y el sistema continúa atendiendo usuarios durante esa preparación.

Si hay una versión nueva y la instalación cumple los requisitos, se inicia el mismo proceso de actualización que utiliza el apartado **Actualizaciones**. Antes de reemplazar archivos, el servicio pausa las operaciones para crear un respaldo de la aplicación y la base de datos. Después instala, reinicia y verifica la nueva versión. Esta etapa supone una interrupción breve del servicio; una actualización en segundo plano no elimina la necesidad de esa pausa.

## Configuración y requisitos

La comprobación automática está activada por defecto. Para desactivarla, agregue a `.env`:

```dotenv
SYSTEM_AUTO_UPDATE=false
```

El cambio se aplica en el siguiente arranque del servicio. `SYSTEM_AUTO_UPDATE=true` la activa explícitamente. En el entorno de pruebas queda desactivada por defecto.

La instalación automática necesita:

- el servidor iniciado por PM2 como **papeleria-sistema**, en una sola instancia y modo `fork`;
- Node.js 20.19 o posterior de la rama 20, 22.12 o posterior de la rama 22, o una versión superior a 22, además de npm disponible;
- una versión instalada identificable: checkout Git limpio en `main` o `HEAD`, o un paquete con identificación y verificación de archivos;
- acceso al origen de actualizaciones y ausencia de otra instalación en curso o recuperación pendiente.

El origen sigue siendo el repositorio y canal autorizados por el motor de actualizaciones. Si hay cambios locales o falta alguno de los requisitos, el servidor conserva la versión instalada y muestra el motivo en **Actualizaciones**. No se descartan archivos locales para permitir la actualización.

## Estado y recuperación

Un administrador puede consultar **Actualizaciones** para ver el resultado de la revisión del último arranque, el avance de una instalación y su historial. La página consulta ese estado periódicamente; esas consultas no vuelven a buscar una versión remota ni solicitan otra instalación. También siguen disponibles **Buscar actualizaciones** e **Instalar actualización** para revisión manual.

Si no hay internet o falla la comprobación, el sistema continúa con la versión actual. Se vuelve a comprobar en el siguiente arranque o con el botón de búsqueda manual. Si el último intento de instalación falló o requirió restaurar la versión anterior, ese mismo commit no se instala otra vez automáticamente: requiere revisar el motivo y decidir un reintento manual. Una versión diferente puede evaluarse en un arranque posterior.

El motor bloquea versiones que cambien los archivos de migraciones o su ejecutor. Esos cambios necesitan el ensayo y procedimiento descritos en [Actualización segura de una sucursal](sucursal-update.md). La actualización automática no ejecuta migraciones nuevas sin ese procedimiento.

Si la instalación nueva no supera la verificación, se intenta recuperar la aplicación anterior. Cuando la recuperación necesita intervención, el sistema lo indica y bloquea otra instalación hasta resolverla. Conserve el historial y los respaldos para revisar el incidente; consulte también [Respaldo y restauración](backup-restore.md).

Si se interrumpe físicamente la PC o el proceso de actualización, puede quedar un trabajo registrado como activo. El arranque conserva ese registro y evita lanzar otra instalación; un responsable debe revisar el proceso y los respaldos antes de recuperar o volver a actualizar.
