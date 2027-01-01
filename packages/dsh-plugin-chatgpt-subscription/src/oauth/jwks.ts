import { JWKS_URL } from "../contract"
import { type FetchLike, REQUEST_TIMEOUT_MS, requestSignal } from "../http"

export interface JwksFetcherOptions {
  readonly fetch: FetchLike
  readonly url?: string
  readonly timeoutMs?: number
}

export function createJwksFetcher(
  options: JwksFetcherOptions,
): (signal?: AbortSignal) => Promise<unknown> {
  const url = options.url ?? JWKS_URL
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  return async (signal) => {
    let response: Response
    try {
      response = await options.fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: requestSignal(signal, timeoutMs),
      })
    } catch {
      throw new Error("Signing key request failed")
    }
    if (!response.ok) throw new Error(`Signing key request failed (HTTP ${response.status})`)
    try {
      return (await response.json()) as unknown
    } catch {
      throw new Error("Signing key response is not valid JSON")
    }
  }
}
