import type { SnapshotSource } from "./types"

export interface Store<T> extends SnapshotSource<T> {
  set(value: T): void
}

type Snapshots<S extends readonly SnapshotSource<unknown>[]> = {
  readonly [K in keyof S]: S[K] extends SnapshotSource<infer T> ? T : never
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (next) => {
      if (sameValue(value, next)) return
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

export function deriveStore<const S extends readonly SnapshotSource<unknown>[], T>(
  sources: S,
  compute: (values: Snapshots<S>) => T,
): SnapshotSource<T> {
  let inputs: readonly unknown[] | null = null
  let value: T | undefined
  const read = (): T => {
    const current = sources.map((source) => source.getSnapshot())
    if (inputs !== null && current.every((entry, index) => entry === inputs?.[index])) {
      return value as T
    }
    const next = compute(current as unknown as Snapshots<S>)
    if (inputs === null || !sameValue(value, next)) value = next
    inputs = current
    return value as T
  }
  return {
    getSnapshot: read,
    subscribe: (listener) => {
      let last = read()
      const notify = (): void => {
        const next = read()
        if (next === last) return
        last = next
        listener()
      }
      const stops = sources.map((source) => source.subscribe(notify))
      return () => {
        for (const stop of stops) stop()
      }
    },
  }
}

function sameValue(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}
