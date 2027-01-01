export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export const REQUEST_TIMEOUT_MS = 30_000

export function requestSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}
