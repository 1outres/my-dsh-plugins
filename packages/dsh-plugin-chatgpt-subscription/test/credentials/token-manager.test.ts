import { describe, expect, it, vi } from "vitest"
import { AccountState } from "../../src/account/state"
import type { Grant, TokenSet } from "../../src/contract"
import { ACCOUNT_KEY } from "../../src/credentials/grant"
import { TokenManager } from "../../src/credentials/token-manager"
import { TokenRequestError } from "../../src/oauth/token"
import { createQueuedCredentialStore, grantRecord } from "../support/credential-store"

const NOW = 1_700_000_000_000
const SCOPES = ["openid", "chatgpt.tokens.use.direct"]

function grant(overrides: Partial<Grant> = {}): Grant {
  return {
    accessToken: "old-access",
    refreshToken: "old-refresh",
    clientId: "oaiapp_saved",
    subject: "subject-1",
    email: "user@example.com",
    idToken: "old-id",
    expiresAt: NOW + 3_600_000,
    scopes: SCOPES,
    ...overrides,
  }
}

function tokens(overrides: Partial<TokenSet> = {}): TokenSet {
  return {
    accessToken: "new-access",
    refreshToken: "new-refresh",
    idToken: "new-id",
    expiresAt: NOW + 3_600_000,
    scopes: SCOPES,
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function setup(
  initial: Grant | "invalid" | undefined,
  options: {
    refresh?: (input: {
      refreshToken: string
      clientId: string
      signal: AbortSignal
    }) => Promise<TokenSet>
    saveRegistration?: () => Promise<void>
    now?: number
  } = {},
) {
  const credentials = createQueuedCredentialStore(
    initial === undefined
      ? {}
      : {
          [ACCOUNT_KEY]:
            initial === "invalid" ? { kind: "api-key", key: "secret" } : grantRecord(initial),
        },
  )
  let expired = false
  const refresh = vi.fn(options.refresh ?? (async () => tokens()))
  const state = new AccountState({
    credentials: credentials as never,
    store: {
      saveRegistration: async () => {
        if (options.saveRegistration !== undefined) await options.saveRegistration()
      },
      setExpired: async (value: boolean) => {
        expired = value
      },
      setRevocationUnconfirmed: async () => {},
    },
    clearCatalog: async () => {},
    now: () => options.now ?? NOW,
    refresh,
    revoke: async () => "confirmed",
  })
  return {
    manager: new TokenManager(state),
    state,
    credentials,
    refresh,
    expired: () => expired,
  }
}

describe("token manager", () => {
  it("returns a fresh access token without refreshing", async () => {
    const harness = setup(grant({ expiresAt: NOW + 180_000 }))
    expect(await harness.manager.accessToken()).toBe("old-access")
    expect(harness.refresh).not.toHaveBeenCalled()
  })

  it("refreshes when less than 180 seconds remain", async () => {
    const harness = setup(grant({ expiresAt: NOW + 179_999 }))
    expect(await harness.manager.accessToken()).toBe("new-access")
    expect(harness.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: "old-refresh", clientId: "oaiapp_saved" }),
    )
  })

  it("keeps the old refresh and id tokens when refresh omits them", async () => {
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        const next = tokens({ expiresAt: NOW + 3_600_000 })
        delete (next as { refreshToken?: string }).refreshToken
        delete (next as { idToken?: string }).idToken
        return next
      },
    })
    expect(await harness.manager.accessToken()).toBe("new-access")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord({
        accessToken: "new-access",
        refreshToken: "old-refresh",
        clientId: "oaiapp_saved",
        subject: "subject-1",
        email: "user@example.com",
        idToken: "old-id",
        expiresAt: NOW + 3_600_000,
        scopes: SCOPES,
      }),
    )
  })

  it.each([
    "invalid_grant",
    "invalid_refresh_token",
    "token_expired",
    "refresh_token_expired",
    "refresh_token_invalidated",
    "refresh_token_reused",
  ])("deletes tokens and marks the sign-in expired on %s", async (code) => {
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        throw new TokenRequestError(`ChatGPT token request failed (${code})`, {
          oauthError: code,
          status: 400,
        })
      },
    })
    await expect(harness.manager.accessToken()).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
    await expect(harness.manager.accessToken()).rejects.toThrow(/Settings/u)
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.expired()).toBe(true)
  })

  it.each([
    [new TokenRequestError("network", { network: true }), "TRANSPORT"],
    [new TokenRequestError("server", { status: 503, oauthError: "server_error" }), "SERVER"],
    [new TokenRequestError("rate", { status: 429, oauthError: "rate_limit" }), "RATE_LIMIT"],
    [new TokenRequestError("invalid response", { status: 200 }), "SERVER"],
  ])("keeps credentials and fails retryably on %s", async (failure, code) => {
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        throw failure
      },
    })
    await expect(harness.manager.accessToken()).rejects.toMatchObject({ code })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true)
    expect(harness.expired()).toBe(false)
  })

  it("fails with the missing credential code when signed out", async () => {
    const harness = setup(undefined)
    await expect(harness.manager.accessToken()).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
    await expect(harness.manager.accessToken()).rejects.toThrow(/Settings/u)
    expect(harness.refresh).not.toHaveBeenCalled()
  })

  it("fails with the invalid credential code for a malformed stored record", async () => {
    const harness = setup("invalid")
    await expect(harness.manager.accessToken()).rejects.toMatchObject({
      code: "INVALID_CREDENTIAL",
    })
    await expect(harness.manager.accessToken()).rejects.toThrow(/Settings/u)
  })

  it("shares one refresh between concurrent callers", async () => {
    const gate = deferred<TokenSet>()
    const refresh = vi.fn(async () => gate.promise)
    const harness = setup(grant({ expiresAt: NOW + 1000 }), { refresh })
    const first = harness.manager.accessToken()
    const second = harness.manager.accessToken()
    gate.resolve(tokens())
    expect(await first).toBe("new-access")
    expect(await second).toBe("new-access")
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("does not share an in-flight refresh after the epoch changes and stores the rotated grant", async () => {
    const gate = deferred<TokenSet>()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        entered()
        return gate.promise
      },
    })
    const oldRequest = harness.manager.accessToken()
    await enteredPromise
    harness.state.beginSignIn()
    const newRequest = harness.manager.accessToken()
    expect(newRequest).not.toBe(oldRequest)
    gate.resolve(tokens())
    await expect(oldRequest).rejects.toMatchObject({ code: "MISSING_CREDENTIAL" })
    await expect(newRequest).resolves.toBe("new-access")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord(
        grant({
          accessToken: "new-access",
          refreshToken: "new-refresh",
          idToken: "new-id",
          expiresAt: NOW + 3_600_000,
        }),
      ),
    )
  })

  it("returns the new account token after sign-in completes", async () => {
    const gate = deferred<TokenSet>()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        entered()
        return gate.promise
      },
    })
    const oldRequest = harness.manager.accessToken()
    await enteredPromise
    harness.state.beginSignIn()
    const epoch = harness.state.epoch()
    const account2 = grant({
      accessToken: "account-2-access",
      refreshToken: "account-2-refresh",
      clientId: "oaiapp_2",
      subject: "subject-2",
      email: "second@example.com",
    })
    const completion = harness.state.completeSignIn({
      epoch,
      registration: {
        clientId: "oaiapp_2",
        subject: "subject-2",
        email: "second@example.com",
      },
      grant: account2,
    })
    gate.resolve(tokens())
    await expect(oldRequest).rejects.toMatchObject({ code: "MISSING_CREDENTIAL" })
    expect(await completion).toBe("saved")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(account2))
    await expect(harness.manager.accessToken()).resolves.toBe("account-2-access")
  })

  it("reports a storage failure when terminal cleanup cannot write the registration", async () => {
    let fail = true
    const harness = setup(grant({ expiresAt: NOW + 1000 }), {
      refresh: async () => {
        throw new TokenRequestError("ChatGPT token request failed (invalid_grant)", {
          oauthError: "invalid_grant",
          status: 400,
        })
      },
      saveRegistration: async () => {
        if (fail) throw new Error("disk")
      },
    })
    await expect(harness.manager.accessToken()).rejects.toMatchObject({ code: "SERVER" })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.state.storageFailed()).toBe(true)
    fail = false
    await expect(harness.manager.accessToken()).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.state.storageFailed()).toBe(true)
  })
})
