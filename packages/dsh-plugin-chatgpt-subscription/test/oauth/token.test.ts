import { describe, expect, it, vi } from "vitest"
import { RESOURCE, TOKEN_URL } from "../../src/contract"
import { REQUEST_TIMEOUT_MS } from "../../src/http"
import { createTokenClient, TokenRequestError } from "../../src/oauth/token"

const NOW = 1_700_000_000_000
const REDIRECT = "http://127.0.0.1:1455/auth/callback"
const SCOPE = "openid email offline_access chatgpt.tokens.use.direct"

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function successBody(extra: Record<string, unknown> = {}) {
  return {
    access_token: "access-token",
    token_type: "Bearer",
    expires_in: 3600,
    scope: SCOPE,
    id_token: "id-token",
    refresh_token: "refresh-token",
    earliest_refresh_at: Math.floor(NOW / 1000) + 3240,
    ...extra,
  }
}

describe("token client", () => {
  it("exchanges a code with the issued client id and PKCE verifier", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse(200, successBody()),
    )
    const client = createTokenClient({ fetch, now: () => NOW })
    const tokens = await client.exchangeCode({
      code: "code-1",
      verifier: "verifier-1",
      redirectUri: REDIRECT,
      clientId: "oaiapp_issued",
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    const [url, init] = call
    expect(url).toBe(TOKEN_URL)
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ "content-type": "application/x-www-form-urlencoded" })
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: REDIRECT,
      client_id: "oaiapp_issued",
      resource: RESOURCE,
    })
    expect(tokens).toEqual({
      accessToken: "access-token",
      refreshToken: "refresh-token",
      idToken: "id-token",
      expiresAt: NOW + 3_600_000,
      scopes: ["openid", "email", "offline_access", "chatgpt.tokens.use.direct"],
    })
  })

  it("requires an id token and refresh token on sign-in", async () => {
    for (const missing of ["id_token", "refresh_token"]) {
      const body = successBody()
      delete body[missing as keyof typeof body]
      const client = createTokenClient({
        fetch: async () => jsonResponse(200, body),
        now: () => NOW,
      })
      await expect(
        client.exchangeCode({
          code: "code-1",
          verifier: "verifier-1",
          redirectUri: REDIRECT,
          clientId: "oaiapp_issued",
        }),
      ).rejects.toBeInstanceOf(TokenRequestError)
    }
  })

  it("rejects a malformed token response", async () => {
    const client = createTokenClient({
      fetch: async () => jsonResponse(200, { ...successBody(), expires_in: "soon" }),
      now: () => NOW,
    })
    await expect(
      client.exchangeCode({
        code: "code-1",
        verifier: "verifier-1",
        redirectUri: REDIRECT,
        clientId: "oaiapp_issued",
      }),
    ).rejects.toBeInstanceOf(TokenRequestError)
  })

  it("does not put tokens in an error message", async () => {
    const client = createTokenClient({
      fetch: async () => jsonResponse(200, { ...successBody(), expires_in: "soon" }),
      now: () => NOW,
    })
    const error = await client
      .exchangeCode({
        code: "code-1",
        verifier: "verifier-1",
        redirectUri: REDIRECT,
        clientId: "oaiapp_issued",
      })
      .catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(TokenRequestError)
    expect(String((error as Error).message)).not.toContain("access-token")
    expect(String((error as Error).message)).not.toContain("refresh-token")
  })

  it("refreshes with the saved client id", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse(200, successBody({ id_token: undefined, refresh_token: undefined })),
    )
    const client = createTokenClient({ fetch, now: () => NOW })
    const tokens = await client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" })
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    expect(Object.fromEntries(new URLSearchParams(String(call[1].body)))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "old-refresh",
      client_id: "oaiapp_saved",
      resource: RESOURCE,
    })
    expect(tokens).toEqual({
      accessToken: "access-token",
      refreshToken: undefined,
      idToken: undefined,
      expiresAt: NOW + 3_600_000,
      scopes: ["openid", "email", "offline_access", "chatgpt.tokens.use.direct"],
    })
  })

  it.each([
    "invalid_grant",
    "invalid_refresh_token",
    "token_expired",
    "refresh_token_expired",
    "refresh_token_invalidated",
    "refresh_token_reused",
  ])("marks %s as a terminal refresh error", async (code) => {
    const client = createTokenClient({
      fetch: async () => jsonResponse(400, { error: code }),
      now: () => NOW,
    })
    await expect(
      client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }),
    ).rejects.toMatchObject({ terminal: true, oauthError: code, status: 400 })
  })

  it("keeps other refresh failures retryable", async () => {
    for (const response of [
      jsonResponse(503, { error: "server_error" }),
      jsonResponse(400, { error: "invalid_client" }),
      jsonResponse(200, { error: "server_error" }),
      new Response("not json", { status: 200 }),
    ]) {
      const client = createTokenClient({ fetch: async () => response, now: () => NOW })
      await expect(
        client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }),
      ).rejects.toMatchObject({ terminal: false })
    }
  })

  it("marks a network failure as a retryable refresh error", async () => {
    const client = createTokenClient({
      fetch: async () => {
        throw new TypeError("fetch failed")
      },
      now: () => NOW,
    })
    await expect(
      client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }),
    ).rejects.toMatchObject({ terminal: false, network: true })
  })

  it("reports a code exchange error with its oauth code", async () => {
    const client = createTokenClient({
      fetch: async () => jsonResponse(400, { error: "invalid_grant" }),
      now: () => NOW,
    })
    await expect(
      client.exchangeCode({
        code: "code-1",
        verifier: "verifier-1",
        redirectUri: REDIRECT,
        clientId: "oaiapp_issued",
      }),
    ).rejects.toMatchObject({ oauthError: "invalid_grant" })
  })

  it("passes a timeout signal to the token request", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse(200, successBody()),
    )
    const client = createTokenClient({ fetch, now: () => NOW })
    await client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" })
    const call = fetch.mock.calls[0]
    if (call === undefined) throw new Error("missing call")
    expect(call[1].signal).toBeInstanceOf(AbortSignal)
    expect(REQUEST_TIMEOUT_MS).toBe(30_000)
  })

  it("aborts a hung token request after the timeout", async () => {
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
    const client = createTokenClient({ fetch, now: () => NOW, timeoutMs: 10 })
    await expect(
      client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }),
    ).rejects.toMatchObject({ terminal: false, network: true })
  })

  it("aborts a token request with the caller signal", async () => {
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
    const client = createTokenClient({ fetch, now: () => NOW })
    await expect(
      client.refresh({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }, controller.signal),
    ).rejects.toMatchObject({ terminal: false, network: true })
  })
})
