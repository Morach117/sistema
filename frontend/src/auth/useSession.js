import { useEffect, useState } from 'react'
import { readSession, subscribeSession } from './session'

export function useSession() {
  const [session, setSession] = useState(readSession)

  useEffect(() => {
    const refreshSession = () => setSession(readSession())
    const unsubscribe = subscribeSession(refreshSession)
    // Catch changes that occurred between the initial render and subscription.
    refreshSession()
    return unsubscribe
  }, [])

  return session
}
