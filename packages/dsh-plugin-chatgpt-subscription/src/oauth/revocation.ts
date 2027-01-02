import { REVOCATION_URL } from "../contract"
import { type FetchLike, requestSignal } from "../http"

export const REVOCATION_MAX_ATTEMPTS = 3
export const REVOCATION_TOTAL_TIMEOUT_MS = 15_000
const DEFAULT_RETRY_DELAYS_MS = [500, 1000] as const

export type RevocationResult = "confirmed" | "unconfirmed"

export interface RevocationInput {
  readonly refreshToken: string
  readonly clientId: string
}

export interface RevocationOptions {
  readonly stillStored: () => Promise<boolean>
}

export interface RevocationClientOptions {
  readonly fetch: FetchLike
  readonly revocationUrl?: string
  readonly retryDelaysMs?: readonly number[]
  readonly totalTimeoutMs?: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

export interface RevocationClient {
  revoke(
    input: RevocationInput,
    options: RevocationOptions,
    signal?: AbortSignal,
  ): Promise<RevocationResult>
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export function createRevocationClient(options: RevocationClientOptions): RevocationClient {
  const url = options.revocationUrl ?? REVOCATION_URL
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
  const totalTimeoutMs = options.totalTimeoutMs ?? REVOCATION_TOTAL_TIMEOUT_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? defaultSleep

  return {
    async revoke(input, revocationOptions, signal) {
      const deadline = now() + totalTimeoutMs
      for (let attempt = 0; attempt < REVOCATION_MAX_ATTEMPTS; attempt += 1) {
        if (isAborted(signal)) return "unconfirmed"
        if (attempt > 0) {
          let stillStored = false
          try {
            stillStored = await revocationOptions.stillStored()
          } catch {
            return "unconfirmed"
          }
          if (!stillStored) return "unconfirmed"
          const delay = delays[attempt - 1] ?? delays.at(-1) ?? 0
          if (now() + delay >= deadline) return "unconfirmed"
          await sleep(delay)
          if (isAborted(signal)) return "unconfirmed"
        }
        const remaining = deadline - now()
        if (remaining <= 0) return "unconfirmed"
        try {
          const response = await withDeadline(
            options.fetch(url, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                token: input.refreshToken,
                token_type_hint: "refresh_token",
                client_id: input.clientId,
              }).toString(),
              signal: requestSignal(signal, remaining),
            }),
            remaining,
          )
          if (response === undefined) return "unconfirmed"
          if (response.status === 200) return "confirmed"
          if (response.status >= 500) continue
          return "unconfirmed"
        } catch {
          if (isAborted(signal)) return "unconfirmed"
        }
      }
      return "unconfirmed"
    },
  }
}
