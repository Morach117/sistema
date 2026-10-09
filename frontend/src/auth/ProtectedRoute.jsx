import { cloneElement } from 'react'
import { Navigate } from 'react-router-dom'
import { canAccess, defaultPathFor } from './permissions'
import { useSession } from './useSession'

export default function ProtectedRoute({ children, module }) {
  const session = useSession()

  if (!session) return <Navigate to="/login" replace />
  if (module && !canAccess(session.user, module)) {
    return <Navigate to={defaultPathFor(session.user)} replace />
  }
  // A different account must remount pages that derive permissions on mount.
  return cloneElement(children, { key: session.token })
}
