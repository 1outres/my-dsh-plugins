export interface AsyncQueue<T> {
  push(value: T): void
  take(signal?: AbortSignal): Promise<T | undefined>
  close(): void
}

export function createAsyncQueue<T>(): AsyncQueue<T> {
  const items: T[] = []
  const waiters = new Set<() => void>()
  let closed = false
  const wake = (): void => {
    for (const resolve of waiters) resolve()
    waiters.clear()
  }
  return {
    push(value) {
      if (!closed) {
        items.push(value)
        wake()
      }
    },
    async take(signal) {
      for (;;) {
        const value = items.shift()
        if (value !== undefined) return value
        if (closed || signal?.aborted === true) return undefined
        await new Promise<void>((resolve) => {
          const done = (): void => {
            signal?.removeEventListener("abort", done)
            waiters.delete(done)
            resolve()
          }
          waiters.add(done)
          signal?.addEventListener("abort", done, { once: true })
        })
      }
    },
    close() {
      closed = true
      items.length = 0
      wake()
    },
  }
}
