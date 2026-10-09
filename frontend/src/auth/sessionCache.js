import { readSession, subscribeSession } from './session'

export function synchronizeSessionCache(queryClient) {
  let currentToken = readSession()?.token
  return subscribeSession(() => {
    const nextToken = readSession()?.token
    if (nextToken !== currentToken) {
      currentToken = nextToken
      // Never show the previous account's cached data after a cross-tab login.
      queryClient.clear()
    }
  })
}
