import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import api from '@/lib/api'
import { saveSession } from '@/auth/session'
import { defaultPathFor } from '@/auth/permissions'
import { useSession } from '@/auth/useSession'
import { BookMarked, AlertCircle, Loader2, ArrowRight, Eye, EyeOff, LockKeyhole } from 'lucide-react'
import { Button } from '@/components/ui/button'
import ThemeToggle from '@/components/layout/ThemeToggle'
import '@/styles/operations.css'

export default function Login() {
  const [usuario, setUsuario] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const session = useSession()
  const sessionPath = session ? defaultPathFor(session.user) : '/login'
  const handleLogin = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await api.post('/api/auth/login', { usuario, password })
      if (res.data.success) {
        saveSession({ token: res.data.token, user: res.data.user })
        navigate(defaultPathFor(res.data.user), { replace: true })
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error de conexión con el servidor')
    } finally {
      setLoading(false)
    }
  }
  if (sessionPath !== '/login') return <Navigate to={sessionPath} replace />
  return (
    <div className="login-workspace">
      <header className="login-brand"><span className="operation-icon"><BookMarked aria-hidden="true" className="h-5 w-5" /></span><span>Papelería Yazmín</span><div className="ml-auto"><ThemeToggle /></div></header>
      <main className="login-desk">
        <section className="login-introduction" aria-labelledby="login-intro-heading"><p className="workspace-eyebrow">Un espacio para trabajar mejor</p><h1 id="login-intro-heading">Cada detalle,<br /><span>en su lugar.</span></h1><p>Tu inventario, tus recepciones y tus clientes.<br className="hidden sm:block" /> Toda la operación de la papelería, a la mano.</p><div className="login-paper-stack" aria-hidden="true"><div className="login-paper login-paper-back" /><div className="login-paper login-paper-middle" /><div className="login-paper login-paper-front"><span className="login-paper-tab">Y / M</span><BookMarked className="h-9 w-9" /><span className="login-paper-title">Mesa de trabajo</span><span className="login-paper-line" /><span className="login-paper-line" /><span className="login-paper-line login-paper-line-short" /><span className="login-paper-footer">PAPELERÍA YAZMÍN</span></div></div></section>
        <section className="login-access workspace-hero" aria-labelledby="login-access-heading">
          <div className="login-access-heading"><span className="operation-icon"><LockKeyhole aria-hidden="true" className="h-5 w-5" /></span><p className="workspace-eyebrow">Acceso al sistema</p><h2 id="login-access-heading">Bienvenido de vuelta</h2><p>Ingresa con tu cuenta para continuar.</p></div>
          {error && <div role="alert" className="mb-6 flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm font-medium text-destructive"><AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
          <form onSubmit={handleLogin} className="space-y-5">
            <div><label htmlFor="login-username" className="mb-2 block text-sm font-medium">Usuario</label><input id="login-username" type="text" autoComplete="username" className="login-input" value={usuario} onChange={(e) => setUsuario(e.target.value)} required autoFocus placeholder="Ingresa tu usuario" /></div>
            <div><label htmlFor="login-password" className="mb-2 block text-sm font-medium">Contraseña</label><div className="login-password"><input id="login-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" className="login-input" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="Ingresa tu contraseña" /><button type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>{showPassword ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}</button></div></div>
            <Button type="submit" className="mt-4 h-12 w-full gap-2 text-base font-semibold" disabled={loading}>{loading ? <><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Ingresando…</> : <>Iniciar sesión <ArrowRight aria-hidden="true" className="h-4 w-4" /></>}</Button>
          </form>
          <p className="login-access-footer">Tu cuenta conserva los accesos asignados por el administrador.</p>
        </section>
      </main>
      <footer className="login-footer">Papelería Yazmín <span>•</span> Operación diaria</footer>
    </div>
  )
}
