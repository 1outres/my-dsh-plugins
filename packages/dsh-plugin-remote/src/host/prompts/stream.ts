import type { RemotePromptEvent } from "../../shared/types"
import type { PromptBroker } from "./broker"

export async function* promptEvents(
  broker: PromptBroker,
  signal?: AbortSignal,
): AsyncIterable<RemotePromptEvent> {
  const queue: RemotePromptEvent[] = []
  let wake: (() => void) | undefined
  const unsubscribe = broker.subscribe((event) => {
    queue.push(event)
    wake?.()
  })
  queue.push({ type: "snapshot", prompts: broker.pending() })
  try {
    while (signal?.aborted !== true) {
      const next = queue.shift()
      if (next !== undefined) {
        yield next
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
