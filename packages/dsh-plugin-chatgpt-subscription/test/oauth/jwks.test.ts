import { describe, expect, it, vi } from "vitest"
import { JWKS_URL } from "../../src/contract"
import { REQUEST_TIMEOUT_MS } from "../../src/http"
import { createJwksFetcher } from "../../src/oauth/jwks"

describe("jwks fetcher", () => {
  it("fetches the key set with a timeout signal", async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(JSON.stringify({ keys: [] }), { status: 200 }),
    )
    const fetcher = createJwksFetcher({ fetch })
    expect(await fetcher()).toEqual({ keys: [] })
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    expect(call[0]).toBe(JWKS_URL)
    expect(call[1].method).toBe("GET")
    expect(call[1].headers).toEqual({ accept: "application/json" })
    expect(call[1].signal).toBeInstanceOf(AbortSignal)
    expect(REQUEST_TIMEOUT_MS).toBe(30_000)
  })

  it("reports an error status", async () => {
    const fetcher = createJwksFetcher({
      fetch: async () => new Response("denied", { status: 403 }),
    })
    await expect(fetcher()).rejects.toThrow(/403/u)
  })

  it("aborts a hung key request after the timeout", async () => {
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init.signal
          if (signal?.aborted) {
            reject(new Error("aborted"))
            return
          }
          signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          })
        }),
    )
    const fetcher = createJwksFetcher({ fetch, timeoutMs: 10 })
    await expect(fetcher()).rejects.toThrow(/Signing key request failed/u)
  })

  it("aborts a key request with the caller signal", async () => {
    const controller = new AbortController()
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          })
          controller.abort()
        }),
    )
    const fetcher = createJwksFetcher({ fetch })
    await expect(fetcher(controller.signal)).rejects.toThrow(/Signing key request failed/u)
  })
})
