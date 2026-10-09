import axios from 'axios'
import { clearSession, readSession } from '../auth/session'

const api = axios.create()

api.interceptors.request.use((config) => {
  const session = readSession()
  if (session) config.headers.Authorization = `Bearer ${session.token}`
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const session = readSession()
    // An old in-flight request must not sign out a newer login in another tab.
    if (error.response?.status === 401
      && session
      && error.config?.headers?.Authorization === `Bearer ${session.token}`) {
      clearSession()
    }
    return Promise.reject(error)
  },
)

export default api
