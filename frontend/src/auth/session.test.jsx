import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { clearSession, saveSession, subscribeSession } from './session'
import { synchronizeSessionCache } from './sessionCache'

const user = { id: 1, usuario: 'admin', nombre: 'Administrador', rol: 'admin', permisos: [] }
const subscriptions = []

afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) unsubscribe()
  clearSession()
  sessionStorage.clear()
})

function storageEvent(key, storageArea = localStorage) {
  window.dispatchEvent(new StorageEvent('storage', { key, storageArea }))
}

describe('cross-tab session subscription', () => {
  it.each(['token', 'user', null])('notifies on a localStorage %s change', (key) => {
    const listener = vi.fn()
    subscriptions.push(subscribeSession(listener))

    storageEvent(key)

    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('ignores unrelated storage values and sessionStorage changes', () => {
    const listener = vi.fn()
    subscriptions.push(subscribeSession(listener))

    storageEvent('theme')
    storageEvent('token', sessionStorage)

    expect(listener).not.toHaveBeenCalled()
  })

  it('stops notifying an unsubscribed consumer', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeSession(listener)

    unsubscribe()
    storageEvent('token')

    expect(listener).not.toHaveBeenCalled()
  })
})

describe('session query cache', () => {
  it('keeps cached data when the same session is broadcast again', () => {
    saveSession({ token: 'same-token', user })
    const queryClient = new QueryClient()
    queryClient.setQueryData(['private-data'], 'cached')
    subscriptions.push(synchronizeSessionCache(queryClient))

    storageEvent('user')

    expect(queryClient.getQueryData(['private-data'])).toBe('cached')
  })

  it('clears cached private data when another tab changes accounts', () => {
    saveSession({ token: 'old-token', user })
    const queryClient = new QueryClient()
    queryClient.setQueryData(['private-data'], 'administrator data')
    subscriptions.push(synchronizeSessionCache(queryClient))

    localStorage.setItem('token', 'new-token')
    storageEvent('token')

    expect(queryClient.getQueryData(['private-data'])).toBeUndefined()
  })

  it('clears cached private data when signing out', () => {
    saveSession({ token: 'old-token', user })
    const queryClient = new QueryClient()
    queryClient.setQueryData(['private-data'], 'administrator data')
    subscriptions.push(synchronizeSessionCache(queryClient))

    clearSession()

    expect(queryClient.getQueryData(['private-data'])).toBeUndefined()
  })
})
