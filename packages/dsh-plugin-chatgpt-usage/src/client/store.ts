import type { UsageState, UsageStore } from "./types"

const DISCONNECTED: UsageState = { connected: false, status: null }

export function createUsageStore(): UsageStore {
  let state = DISCONNECTED
  const listeners = new Set<() => void>()
  const publish = (next: UsageState): void => {
    state = next
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    receive(item) {
      publish(
        item.kind === "empty"
          ? { connected: true, status: null }
          : { connected: true, status: item.status },
      )
    },
    receiveStatus(status) {
      if (status === null) return
      publish({ connected: true, status })
    },
    reset() {
      if (state === DISCONNECTED) return
      publish(DISCONNECTED)
    },
  }
}
