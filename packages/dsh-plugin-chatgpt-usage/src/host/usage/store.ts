import type { UsageStatus } from "../../shared/contract"

export interface UsageStatusStore {
  current(): UsageStatus | null
  subscribe(listener: () => void): () => void
  publish(status: UsageStatus): void
}

export function createUsageStatusStore(): UsageStatusStore {
  let current: UsageStatus | null = null
  const listeners = new Set<() => void>()
  return {
    current: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    publish(status) {
      current = status
      for (const listener of [...listeners]) listener()
    },
  }
}
