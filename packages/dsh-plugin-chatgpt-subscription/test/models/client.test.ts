import { describe, expect, it, vi } from "vitest"
import { MODELS_URL } from "../../src/contract"
import { createModelsClient } from "../../src/models/client"

describe("models client", () => {
  it("requests the account model list with the access token", async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(JSON.stringify({ models: [] }), { status: 200 }),
    )
    const client = createModelsClient(fetch)
    expect(await client.fetch("access-token")).toEqual({ models: [] })
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    const [url, init] = call
    expect(url).toBe(MODELS_URL)
    expect(init.method).toBe("GET")
    expect(init.headers).toEqual({
      authorization: "Bearer access-token",
      accept: "application/json",
    })
  })

  it("fails without leaking the token on an error status", async () => {
    const client = createModelsClient(async () => new Response("denied", { status: 401 }))
    const failure = await client.fetch("secret-access-token").catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(String((failure as Error).message)).toContain("401")
    expect(String((failure as Error).message)).not.toContain("secret-access-token")
  })

  it("fails without leaking the token on a network error", async () => {
    const client = createModelsClient(async () => {
      throw new TypeError("fetch failed")
    })
    const failure = await client.fetch("secret-access-token").catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(String((failure as Error).message)).not.toContain("secret-access-token")
  })

  it("fails on a response that is not JSON", async () => {
    const client = createModelsClient(async () => new Response("not json", { status: 200 }))
    await expect(client.fetch("token")).rejects.toThrow()
  })

  it("passes a timeout signal to the models request", async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(JSON.stringify({ models: [] }), { status: 200 }),
    )
    const client = createModelsClient(fetch)
    await client.fetch("access-token")
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    expect(call[1].signal).toBeInstanceOf(AbortSignal)
  })

  it("aborts a hung models request after the timeout", async () => {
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
    const client = createModelsClient(fetch, "https://example.test/models", 10)
    await expect(client.fetch("access-token")).rejects.toThrow(/models request failed/u)
  })

  it("aborts a models request with the caller signal", async () => {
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
    const client = createModelsClient(fetch)
    await expect(client.fetch("access-token", controller.signal)).rejects.toThrow(
      /models request failed/u,
    )
  })
})
