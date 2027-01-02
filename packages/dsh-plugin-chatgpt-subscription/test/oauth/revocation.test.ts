import { describe, expect, it, vi } from "vitest"
import { REVOCATION_URL } from "../../src/contract"
import {
  createRevocationClient,
  REVOCATION_MAX_ATTEMPTS,
  REVOCATION_TOTAL_TIMEOUT_MS,
} from "../../src/oauth/revocation"

const INPUT = { refreshToken: "refresh-1", clientId: "oaiapp_1" }

function empty(status: number): Response {
  return new Response(null, { status })
}

describe("token revocation", () => {
  it("uses three attempts and fifteen seconds by default", () => {
    expect(REVOCATION_MAX_ATTEMPTS).toBe(3)
    expect(REVOCATION_TOTAL_TIMEOUT_MS).toBe(15_000)
  })

  it("posts the refresh token form-encoded to the revocation endpoint", async () => {
    const fetch = vi.fn(async (_input: string, _init: RequestInit) => empty(200))
    const client = createRevocationClient({ fetch })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe("confirmed")
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(REVOCATION_URL)
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ "content-type": "application/x-www-form-urlencoded" })
    const body = new URLSearchParams(String(init.body))
    expect(body.get("token")).toBe("refresh-1")
    expect(body.get("token_type_hint")).toBe("refresh_token")
    expect(body.get("client_id")).toBe("oaiapp_1")
  })

  it("retries a 5xx response with backoff and succeeds", async () => {
    let calls = 0
    const fetch = vi.fn(async () => {
      calls += 1
      return empty(calls < 3 ? 503 : 200)
    })
    const sleep = vi.fn(async (_ms: number) => {})
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [10, 20],
      now: () => 0,
      sleep,
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe("confirmed")
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([10, 20])
  })

  it("gives up after three failed attempts", async () => {
    const fetch = vi.fn(async () => empty(500))
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [1, 1],
      now: () => 0,
      sleep: async () => {},
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe(
      "unconfirmed",
    )
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("retries a network failure", async () => {
    let calls = 0
    const fetch = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error("offline")
      return empty(200)
    })
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [1],
      now: () => 0,
      sleep: async () => {},
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe("confirmed")
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it("does not retry a 4xx response", async () => {
    const fetch = vi.fn(async () => empty(400))
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [1, 1],
      now: () => 0,
      sleep: async () => {},
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe(
      "unconfirmed",
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("stops retrying when the refresh token is no longer stored", async () => {
    const fetch = vi.fn(async () => empty(500))
    const stillStored = vi.fn(async () => false)
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [1, 1],
      now: () => 0,
      sleep: async () => {},
    })
    await expect(client.revoke(INPUT, { stillStored })).resolves.toBe("unconfirmed")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(stillStored).toHaveBeenCalledTimes(1)
  })

  it("does not wait past its total time budget", async () => {
    let clock = 0
    const fetch = vi.fn(async () => empty(500))
    const sleep = vi.fn(async (ms: number) => {
      clock += ms
    })
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [100, 100],
      totalTimeoutMs: 50,
      now: () => clock,
      sleep,
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe(
      "unconfirmed",
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("returns unconfirmed when the fetch never settles", async () => {
    const fetch = vi.fn(
      async (_input: string, _init: RequestInit) => new Promise<Response>(() => {}),
    )
    const client = createRevocationClient({
      fetch,
      retryDelaysMs: [1, 1],
      totalTimeoutMs: 20,
    })
    await expect(client.revoke(INPUT, { stillStored: async () => true })).resolves.toBe(
      "unconfirmed",
    )
  })

  it("stops when the caller aborts", async () => {
    const fetch = vi.fn(async () => empty(200))
    const client = createRevocationClient({ fetch })
    const controller = new AbortController()
    controller.abort()
    await expect(
      client.revoke(INPUT, { stillStored: async () => true }, controller.signal),
    ).resolves.toBe("unconfirmed")
    expect(fetch).not.toHaveBeenCalled()
  })
})
