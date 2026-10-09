# Sucursales remotas con Tailscale

El sistema primero busca la Central en la red local. Si no la encuentra, busca equipos en la red privada de Tailscale y valida el anuncio firmado de la Central. No usa una IP pública, no necesita abrir puertos del módem y no muestra las direcciones internas en la pantalla.

## Preparar cada computadora

1. Ejecuta PowerShell como administrador y corre:

   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\scripts\install-tailscale.ps1
   ```

2. Inicia sesión con **la misma cuenta de Tailscale** en la Central y en cada sucursal. Ese único inicio de sesión es necesario para que Tailscale autorice cada computadora en tu red privada.
3. Abre el sistema en todas las computadoras. Configura una sola como **Central** y las demás como **Sucursal**.
4. En la Central, abre *Clientes → Configuración* y pulsa **Generar código de vínculo**. Comparte ese código solamente con el administrador de la sucursal que vas a autorizar. El código dura 10 minutos.
5. En cada Sucursal, abre *Clientes → Configuración*. La Central aparecerá sola, con el texto “red privada de sucursales”. Selecciona la Central, pega su código temporal y pulsa **Conectar con la Central seleccionada**. La primera autorización requiere el código; las reconexiones de sucursales ya vinculadas son automáticas.

La aplicación mantiene su sincronización local cuando una sucursal se queda sin Internet. Al recuperar la conexión, reintenta automáticamente y envía los cambios pendientes.

Las solicitudes y respuestas se firman con Ed25519. Cada sucursal queda vinculada a la identidad verificada de su Central. Tailscale cifra el tráfico remoto con WireGuard; las firmas por sí solas no cifran el HTTP de la red LAN. Limita los permisos de Tailscale a los equipos y puertos necesarios y evita publicar el puerto de Node en Internet. Consulta [cifrado de Tailscale](https://tailscale.com/docs/concepts/tailscale-encryption) y [control de acceso](https://tailscale.com/docs/features/access-control).

Para la búsqueda ampliada de Recepciones por proveedor o nombre, actualiza también las instalaciones remotas. Las versiones anteriores mantienen únicamente la búsqueda por código exacto. Cada sucursal devuelve como máximo 10 coincidencias; el operador debe seleccionar el código correcto antes de usarlo.

## Comprobación rápida

En cualquier computadora, ejecuta:

```powershell
& 'C:\Program Files\Tailscale\tailscale.exe' status
```

La Central y las sucursales deben aparecer como conectadas. Si no aparece ninguna Central en el sistema, confirma primero esa salida y que el servidor Node esté iniciado en la Central.
