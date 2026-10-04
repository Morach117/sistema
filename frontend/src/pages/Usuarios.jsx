import ManagementHeader from '@/components/management/ManagementHeader'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import axios from '@/lib/api'
import { EMPLOYEE_PERMISSION_OPTIONS } from '@/auth/permissions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import LoadingState from '@/components/ui/LoadingState'
import { UserPlus, Trash2, Edit2, ShieldAlert, Check } from 'lucide-react'
import Swal from 'sweetalert2'

export default function Usuarios() {
  const queryClient = useQueryClient()
  const [isEditing, setIsEditing] = useState(false)
  const [formData, setFormData] = useState({ id: null, nombre: '', usuario: '', password: '', rol: 'empleado', permisos: [] })

  const { data: usuarios, isLoading } = useQuery({
    queryKey: ['usuarios'],
    queryFn: async () => {
      const res = await axios.get('/api/usuarios/listar')
      return res.data
    }
  })

  const { data: logs, isLoading: loadingLogs } = useQuery({
    queryKey: ['auditoria_logs'],
    queryFn: async () => {
      const res = await axios.get('/api/usuarios/logs')
      return res.data
    }
  })

  const saveMutation = useMutation({
    mutationFn: async (data) => {
      await axios.post('/api/usuarios/guardar', data);
      if (data.id && data.rol === 'empleado') {
          await axios.post('/api/usuarios/permisos/guardar', { usuario_id: data.id, modulos: data.permisos });
      } else if (!data.id && data.rol === 'empleado') {
          // New user doesn't have ID yet in formData, we'd need it to save permissions. 
          // For a robust system, backend should handle permissions inside /guardar, but we can refactor slightly.
          // Wait, the API `/api/usuarios/guardar` does not return the inserted ID currently. 
          // Let's modify backend to return ID or handle permissions here.
          // Actually, let's just make it a separate step or modify backend to accept 'permisos' array.
      }
      return data;
    },
    onSuccess: () => {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Usuario guardado', showConfirmButton: false, timer: 1500 })
      queryClient.invalidateQueries(['usuarios'])
      queryClient.invalidateQueries(['auditoria_logs'])
      resetForm()
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al guardar', 'error')
  })

  const deleteMutation = useMutation({
    mutationFn: (id) => axios.post('/api/usuarios/eliminar', { id }),
    onSuccess: () => {
      Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Usuario eliminado', showConfirmButton: false, timer: 1500 })
      queryClient.invalidateQueries(['usuarios'])
      queryClient.invalidateQueries(['auditoria_logs'])
    },
    onError: (err) => Swal.fire('Error', err.response?.data?.error || 'Error al eliminar', 'error')
  })

  const resetForm = () => {
    setIsEditing(false)
    setFormData({ id: null, nombre: '', usuario: '', password: '', rol: 'empleado', permisos: [] })
  }

  const handleEdit = async (user) => {
    let userPerms = [];
    if (user.rol === 'empleado') {
      try {
        const res = await axios.get(`/api/usuarios/permisos/${user.id}`);
        userPerms = res.data.permisos || [];
      } catch (e) {
        console.error("Error fetching permissions", e);
      }
    }
    setFormData({ id: user.id, nombre: user.nombre, usuario: user.usuario, password: '', rol: user.rol, permisos: userPerms })
    setIsEditing(true)
  }

  const handleDelete = (id) => {
    Swal.fire({
      title: '¿Eliminar usuario?',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: 'hsl(var(--primary))',
      confirmButtonText: 'Eliminar'
    }).then((res) => {
      if (res.isConfirmed) deleteMutation.mutate(id)
    })
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    saveMutation.mutate(formData)
  }

  return (
    <div className="page-workspace space-y-6 pb-10">
      
      <ManagementHeader icon={UserPlus} eyebrow="Equipo · Administración" title="Usuarios y Accesos" description="Gestiona las cuentas, sus permisos y la actividad reciente del equipo.">
        {!isEditing && <Button onClick={() => setIsEditing(true)} className="gap-2"><UserPlus aria-hidden="true" className="w-4 h-4" />Nuevo Usuario</Button>}
      </ManagementHeader>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(19rem,0.8fr)_minmax(0,1.7fr)]">
        
        {/* Columna Izquierda: Formulario (si aplica) o Logs */}
        <div className="min-w-0 space-y-6">
          {isEditing ? (
            <Card className="border border-border bg-card border-primary/50 relative overflow-hidden">
              <CardHeader className="pb-4">
                <CardTitle className="text-lg font-semibold text-foreground flex items-center gap-2">
                  <Edit2 className="w-5 h-5 text-primary" />
                  {formData.id ? 'Editar Usuario' : 'Nuevo Usuario'}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="user-full-name" className="text-xs font-semibold text-muted-foreground">Nombre completo</label>
                    <input id="user-full-name" type="text" required className="min-h-11 w-full mt-1 bg-background border border-input rounded-lg px-3 py-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                      value={formData.nombre} onChange={e => setFormData({...formData, nombre: e.target.value})} />
                  </div>
                  <div>
                    <label htmlFor="user-login-name" className="text-xs font-semibold text-muted-foreground">Usuario de acceso</label>
                    <input id="user-login-name" type="text" autoComplete="off" required className="min-h-11 w-full mt-1 bg-background border border-input rounded-lg px-3 py-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                      value={formData.usuario} onChange={e => setFormData({...formData, usuario: e.target.value})} />
                  </div>
                  <div>
                    <label htmlFor="user-password" className="text-xs font-semibold text-muted-foreground">
                      Contraseña {formData.id && <span className="text-warning normal-case font-medium">(Dejar en blanco para no cambiar)</span>}
                    </label>
                    <input id="user-password" type="password" autoComplete="new-password" required={!formData.id} className="min-h-11 w-full mt-1 bg-background border border-input rounded-lg px-3 py-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                      value={formData.password} onChange={e => setFormData({...formData, password: e.target.value})} />
                  </div>
                  <div>
                    <label htmlFor="user-system-role" className="text-xs font-semibold text-muted-foreground">Rol del sistema</label>
                    <select id="user-system-role" className="min-h-11 w-full mt-1 bg-background border border-input rounded-lg px-3 py-2 text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring"
                      value={formData.rol} onChange={e => setFormData({...formData, rol: e.target.value})}>
                      <option value="empleado">Empleado (Operativo)</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>
                  
                  {formData.rol === 'empleado' && formData.id && (
                    <div className="pt-2 border-t border-border">
                      <label className="text-xs font-semibold text-muted-foreground mb-2 block">Módulos Permitidos</label>
                      <div className="grid grid-cols-2 gap-2">
                        {EMPLOYEE_PERMISSION_OPTIONS.map(({ module, label }) => (
                          <label key={module} className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                            <input type="checkbox" className="rounded border-border bg-card text-primary focus:ring-ring"
                              checked={formData.permisos.includes(module)}
                              onChange={(e) => {
                                const newPerms = e.target.checked
                                  ? [...formData.permisos, module]
                                  : formData.permisos.filter(p => p !== module);
                                setFormData({...formData, permisos: newPerms})
                              }} />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground mt-2">* Para editar permisos de un usuario nuevo, primero guárdalo y luego dale clic en editar.</p>
                      <p className="text-xs text-muted-foreground mt-1">La configuración de la central de Clientes es exclusiva de administradores.</p>
                    </div>
                  )}

                  <div className="flex gap-3 pt-4">
                    <Button type="button" variant="outline" className="flex-1 border-border text-foreground" onClick={resetForm}>Cancelar</Button>
                    <Button type="submit" className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground" disabled={saveMutation.isPending}>
                      <Check className="w-4 h-4 mr-2" /> Guardar
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          ) : (
            <Card className="border border-border bg-card">
              <CardHeader className="pb-3 border-b border-border bg-background">
                <CardTitle className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-primary" /> Registro de Auditoría
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="h-[400px] overflow-y-auto custom-scrollbar p-4 space-y-3">
                  {loadingLogs ? (
                    <LoadingState compact label="Cargando actividad…" className="py-10" />
                  ) : logs?.length === 0 ? (
                    <div className="text-center text-muted-foreground text-xs font-medium py-10">Sin registros recientes</div>
                  ) : (
                    logs?.map(log => (
                      <div key={log.id} className="bg-background p-3 rounded-lg border border-border">
                        <div className="flex justify-between items-start mb-1">
                          <span className="text-xs font-semibold text-primary">{log.accion}</span>
                          <span className="text-xs font-medium text-muted-foreground">{new Date(log.fecha).toLocaleString()}</span>
                        </div>
                        <p className="text-xs text-foreground font-medium mb-1">{log.detalle}</p>
                        <span className="text-xs font-medium text-muted-foreground bg-card px-1.5 py-0.5 rounded">👤 {log.autor}</span>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Columna Derecha: Tabla de Usuarios */}
        <div className="min-w-0">
          <Card className="workspace-panel overflow-hidden h-full flex flex-col">
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-left text-sm">
                <thead className="bg-background border-b border-border text-muted-foreground text-xs font-semibold sticky top-0 z-10">
                  <tr>
                    <th className="px-6 py-4">Usuario</th>
                    <th className="px-6 py-4">Detalles</th>
                    <th className="px-6 py-4">Rol</th>
                    <th className="px-6 py-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {isLoading ? (
                    <tr><td colSpan="4"><LoadingState compact label="Cargando usuarios…" className="py-10" /></td></tr>
                  ) : usuarios?.length > 0 ? (
                    usuarios.map((u) => (
                      <tr key={u.id} className="hover:bg-accent transition-colors">
                        <td className="px-6 py-4">
                          <div className="font-semibold text-foreground text-base">{u.usuario}</div>
                          <div className="text-xs font-medium text-muted-foreground">{u.nombre}</div>
                        </td>
                        <td className="px-6 py-4">
                          <span className={`px-2 py-0.5 rounded text-xs font-semibold   border ${u.activo ? 'bg-success/10 text-success border-success/20' : 'bg-destructive/10 text-destructive border-destructive/20'}`}>
                            {u.activo ? 'Activo' : 'Inactivo'}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                           <span className={`px-2 py-0.5 rounded text-xs font-semibold   border ${u.rol === 'admin' ? 'bg-primary/10 text-primary border-primary/20' : 'bg-secondary text-muted-foreground border-border'}`}>
                            {u.rol}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right space-x-2">
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-primary hover:text-primary hover:bg-primary/20" aria-label={`Editar usuario ${u.usuario}`} onClick={() => handleEdit(u)}>
                            <Edit2 className="w-4 h-4" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/20" aria-label={`Eliminar usuario ${u.usuario}`} onClick={() => handleDelete(u.id)}>
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan="4" className="text-center py-10 text-muted-foreground font-medium">No se encontraron usuarios.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

      </div>
    </div>
  )
}
