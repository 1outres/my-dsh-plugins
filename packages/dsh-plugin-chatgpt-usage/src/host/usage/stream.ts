import type { UsageStatus, UsageStreamState } from "../../shared/contract"

export interface UsageStatusSource {
  current(): UsageStatus | null
  subscribe(listener: () => void): () => void
}

export async function* usageStatusStream(
  source: UsageStatusSource,
  signal?: AbortSignal,
): AsyncIterable<UsageStreamState> {
  const pending: UsageStatus[] = []
  let wake: (() => void) | undefined
  let last: UsageStreamState | undefined
  const unsubscribe = source.subscribe(() => {
    const current = source.current()
    if (current !== null) pending.push(current)
    wake?.()
  })
  const current = source.current()
  try {
    last = current === null ? { kind: "empty" } : { kind: "status", status: current }
    yield last
    while (signal?.aborted !== true) {
      const next = pending.shift()
      if (next !== undefined) {
        if (last?.kind === "status" && next === last.status) continue
        last = { kind: "status", status: next }
        yield last
        continue
      }
      await new Promise<void>((resolve) => {
        wake = resolve
        const onAbort = (): void => {
          signal?.removeEventListener("abort", onAbort)
          resolve()
        }
        signal?.addEventListener("abort", onAbort, { once: true })
      })
      wake = undefined
    }
  } finally {
    unsubscribe()
  }
}
