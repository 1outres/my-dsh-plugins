export interface SnapshotStore<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface MutableSnapshotStore<T> extends SnapshotStore<T> {
  set(next: T): void
  update(change: (current: T) => T): void
}

export function createSnapshotStore<T>(initial: T): MutableSnapshotStore<T> {
  let state = initial
  const listeners = new Set<() => void>()
  const set = (next: T): void => {
    if (Object.is(next, state)) return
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
    set,
    update: (change) => set(change(state)),
  }
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function browserStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
