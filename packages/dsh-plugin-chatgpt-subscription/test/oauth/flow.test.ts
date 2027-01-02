import type { CredentialRecord } from "@deepseek-ai/dsh-credentials"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AccountState } from "../../src/account/state"
import {
  AGENT_NAME_HINT,
  ATTEMPT_TTL_MS,
  DYNAMIC_CLIENT_ID,
  type ExchangeTokens,
  type Grant,
  type IdTokenClaims,
  type LoopbackHandle,
  REDIRECT_URI,
  type Registration,
} from "../../src/contract"
import { ACCOUNT_KEY } from "../../src/credentials/grant"
import { SignInFlow, type SignInFlowPorts } from "../../src/oauth/flow"
import { createQueuedCredentialStore, grantRecord } from "../support/credential-store"

const NOW = 1_700_000_000_000
const HOST_ID = "urn:uuid:11111111-1111-4111-8111-111111111111"
const SAVED: Registration = {
  clientId: "oaiapp_saved",
  subject: "subject-1",
  email: "user@example.com",
}
const TOKENS: ExchangeTokens = {
  accessToken: "new-access",
  refreshToken: "new-refresh",
  idToken: "new-id-token",
  expiresAt: NOW + 3_600_000,
  scopes: ["openid", "chatgpt.tokens.use.direct"],
}
const CLAIMS: IdTokenClaims = {
  sub: "subject-1",
  email: "user@example.com",
  iss: "https://auth.openai.com",
  aud: ["oaiapp_issued"],
  exp: 1_700_003_600,
  iat: 1_700_000_000,
  nonce: "nonce-1",
}

function grant(overrides: Partial<Grant> = {}): Grant {
  return {
    accessToken: "access",
    refreshToken: "refresh",
    clientId: "oaiapp_saved",
    subject: "subject-1",
    email: "user@example.com",
    idToken: "id-token",
    expiresAt: NOW + 3_600_000,
    scopes: ["openid", "chatgpt.tokens.use.direct"],
    ...overrides,
  }
}

function callback(params: Record<string, string>): string {
  return `http://127.0.0.1:1455/auth/callback?${new URLSearchParams(params).toString()}`
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function writeGate() {
  const entered = deferred<void>()
  const release = deferred<void>()
  return {
    entered: entered.promise,
    release: () => release.resolve(),
    wait: async () => {
      entered.resolve()
      await release.promise
    },
  }
}

function listenerHandle(): LoopbackHandle & { close: ReturnType<typeof vi.fn> } {
  return { listening: true, port: 1455, close: vi.fn(async () => {}) }
}

interface Harness {
  flow: SignInFlow
  ports: SignInFlowPorts
  account: AccountState
  credentials: ReturnType<typeof createQueuedCredentialStore>
  callbacks: ((url: string) => Promise<boolean> | boolean)[]
  handles: (LoopbackHandle & { close: ReturnType<typeof vi.fn> })[]
  onSignedIn: ReturnType<typeof vi.fn>
  setNow(value: number): void
  setRegistration(value: Registration | undefined): void
  setGrant(value: Grant): void
  setInvalidGrant(): void
  registration(): Registration | undefined
  expired(): boolean
  revocationUnconfirmed(): boolean
}

function makeFlow(
  overrides: Partial<SignInFlowPorts> = {},
  options: {
    registration?: Registration
    grant?: Grant
    invalidGrant?: boolean
    beforeSaveRegistration?: () => Promise<void>
    beforeSetExpired?: () => Promise<void>
  } = {},
): Harness {
  let now = NOW
  let registration = options.registration
  let expired = false
  let revocationUnconfirmed = false
  const initial: Record<string, CredentialRecord> = {}
  if (options.grant !== undefined) initial[ACCOUNT_KEY] = grantRecord(options.grant)
  if (options.invalidGrant === true) initial[ACCOUNT_KEY] = { kind: "api-key", key: "secret" }
  const credentials = createQueuedCredentialStore(initial)
  const refresh = vi.fn(async () => TOKENS)
  const account = new AccountState({
    credentials: credentials as never,
    store: {
      saveRegistration: vi.fn(async (next: Registration) => {
        if (options.beforeSaveRegistration !== undefined) {
          await options.beforeSaveRegistration()
        }
        registration = next
      }),
      setExpired: vi.fn(async (value: boolean) => {
        if (options.beforeSetExpired !== undefined) await options.beforeSetExpired()
        expired = value
      }),
      setRevocationUnconfirmed: vi.fn(async (value: boolean) => {
        revocationUnconfirmed = value
      }),
    },
    clearCatalog: vi.fn(async () => {}),
    now: () => now,
    refresh,
    revoke: vi.fn(async () => "confirmed" as const),
  })
  const callbacks: ((url: string) => Promise<boolean> | boolean)[] = []
  const handles: (LoopbackHandle & { close: ReturnType<typeof vi.fn> })[] = []
  const onSignedIn = vi.fn(async () => {})
  let sequence = 0
  const ports: SignInFlowPorts = {
    now: () => now,
    epoch: () => account.epoch(),
    signal: () => account.signal(),
    beginSignIn: () => account.beginSignIn(),
    cancelSignIn: () => account.cancelSignIn(),
    stop: () => account.stop(),
    signOutGeneration: () => account.signOutGeneration(),
    hostId: vi.fn(async () => HOST_ID),
    registration: vi.fn(async () => registration),
    grant: () => account.grant(),
    completeSignIn: (input) => account.completeSignIn(input),
    exchangeCode: vi.fn(async () => TOKENS),
    verifyIdToken: vi.fn(async (_token, expected) => ({
      ...CLAIMS,
      nonce: expected.nonce,
    })),
    listen: vi.fn(async (onCallback: (url: string) => Promise<boolean> | boolean) => {
      callbacks.push(onCallback)
      const handle = listenerHandle()
      handles.push(handle)
      return handle
    }),
    generateSecrets: vi.fn(() => {
      sequence += 1
      return {
        state: `state-${sequence}`,
        nonce: `nonce-${sequence}`,
        verifier: `verifier-${sequence}`,
        challenge: `challenge-${sequence}`,
      }
    }),
    onSignedIn,
    ...overrides,
  }
  return {
    flow: new SignInFlow(ports),
    ports,
    account,
    credentials,
    callbacks,
    handles,
    onSignedIn,
    setNow: (value) => {
      now = value
    },
    setRegistration: (value) => {
      registration = value
    },
    setGrant: (value) => {
      credentials.records.set(ACCOUNT_KEY, grantRecord(value))
    },
    setInvalidGrant: () => {
      credentials.records.set(ACCOUNT_KEY, { kind: "api-key", key: "secret" })
    },
    registration: () => registration,
    expired: () => expired,
    revocationUnconfirmed: () => revocationUnconfirmed,
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe("sign-in flow", () => {
  it("starts a new registration and completes it from the listener", async () => {
    const harness = makeFlow()
    expect(await harness.flow.start("new")).toEqual({ ok: true })
    const pending = harness.flow.pending()
    expect(pending).not.toBeNull()
    expect(pending?.listening).toBe(true)
    expect(pending?.expiresAt).toBe(NOW + ATTEMPT_TTL_MS)
    const url = new URL(pending?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe(DYNAMIC_CLIENT_ID)
    expect(url.searchParams.get("agent_name_hint")).toBe(AGENT_NAME_HINT)
    expect(url.searchParams.get("ext_agent_host_id")).toBe(HOST_ID)
    expect(url.searchParams.get("state")).toBe("state-1")
    expect(url.searchParams.get("nonce")).toBe("nonce-1")
    expect(url.searchParams.get("code_challenge")).toBe("challenge-1")
    expect(harness.ports.hostId).toHaveBeenCalled()

    harness.callbacks[0]?.(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    await vi.waitFor(() => expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true))

    expect(harness.ports.exchangeCode).toHaveBeenCalledWith(
      {
        code: "code-1",
        verifier: "verifier-1",
        redirectUri: REDIRECT_URI,
        clientId: "oaiapp_issued",
      },
      expect.any(AbortSignal),
    )
    expect(harness.ports.verifyIdToken).toHaveBeenCalledWith(
      "new-id-token",
      { clientId: "oaiapp_issued", nonce: "nonce-1" },
      expect.any(AbortSignal),
    )
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_issued",
      subject: "subject-1",
      email: "user@example.com",
    })
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord({
        accessToken: "new-access",
        refreshToken: "new-refresh",
        clientId: "oaiapp_issued",
        subject: "subject-1",
        email: "user@example.com",
        idToken: "new-id-token",
        expiresAt: NOW + 3_600_000,
        scopes: ["openid", "chatgpt.tokens.use.direct"],
      }),
    )
    expect(harness.expired()).toBe(false)
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
    expect(harness.flow.error()).toBeNull()
    expect(harness.flow.pending()).toBeNull()
    expect(harness.flow.completing()).toBe(false)
    expect(harness.handles[0]?.close).toHaveBeenCalled()
  })

  it("uses the saved client id and hints and refreshes models from the paste path", async () => {
    const harness = makeFlow({}, { registration: SAVED, grant: grant() })
    expect(await harness.flow.start("saved")).toEqual({ ok: true })
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved")
    expect(url.searchParams.has("agent_name_hint")).toBe(false)
    expect(url.searchParams.get("id_token_hint")).toBe("id-token")
    expect(url.searchParams.get("login_hint")).toBe("user@example.com")

    const outcome = await harness.flow.complete(callback({ code: "code-1", state: "state-1" }))
    expect(outcome).toEqual({ ok: true })
    expect(harness.ports.exchangeCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "oaiapp_saved" }),
      expect.any(AbortSignal),
    )
    expect(harness.ports.verifyIdToken).toHaveBeenCalledWith(
      "new-id-token",
      { clientId: "oaiapp_saved", nonce: "nonce-1" },
      expect.any(AbortSignal),
    )
    expect(harness.registration()).toEqual(SAVED)
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
  })

  it("does not send an id token hint when no id token is kept", async () => {
    const harness = makeFlow({}, { registration: SAVED, grant: grant({ idToken: undefined }) })
    await harness.flow.start("saved")
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.has("id_token_hint")).toBe(false)
    expect(url.searchParams.get("login_hint")).toBe("user@example.com")
  })

  it("takes the saved identity and hints from the grant, not a stale registration", async () => {
    const harness = makeFlow(
      {
        verifyIdToken: vi.fn(async () => ({
          ...CLAIMS,
          sub: "subject-grant",
          email: "grant@example.com",
          nonce: "nonce-1",
        })),
      },
      {
        registration: {
          clientId: "oaiapp_registration",
          subject: "subject-registration",
          email: "registration@example.com",
        },
        grant: grant({
          clientId: "oaiapp_grant",
          subject: "subject-grant",
          email: "grant@example.com",
          idToken: "grant-id-token",
        }),
      },
    )
    expect(await harness.flow.start("saved")).toEqual({ ok: true })
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_grant")
    expect(url.searchParams.get("id_token_hint")).toBe("grant-id-token")
    expect(url.searchParams.get("login_hint")).toBe("grant@example.com")
    expect(await harness.flow.complete(callback({ code: "code-1", state: "state-1" }))).toEqual({
      ok: true,
    })
    expect(harness.ports.exchangeCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "oaiapp_grant" }),
      expect.any(AbortSignal),
    )
  })

  it("does not send a registration email with a grant client id", async () => {
    const harness = makeFlow(
      {},
      {
        registration: SAVED,
        grant: grant({ email: null }),
      },
    )
    await harness.flow.start("saved")
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved")
    expect(url.searchParams.has("login_hint")).toBe(false)
  })

  it("replaces an invalid stored grant with a new sign-in", async () => {
    const harness = makeFlow({}, { registration: SAVED, invalidGrant: true })
    await harness.flow.start("saved")
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved")
    expect(url.searchParams.has("id_token_hint")).toBe(false)
    expect(url.searchParams.get("login_hint")).toBe("user@example.com")
    expect(await harness.flow.complete(callback({ code: "code-1", state: "state-1" }))).toEqual({
      ok: true,
    })
    expect((await harness.account.grant()).kind).toBe("valid")
  })

  it("refuses a saved sign-in without a saved account", async () => {
    const harness = makeFlow()
    expect(await harness.flow.start("saved")).toEqual({ ok: false, code: "no-saved-account" })
    expect(harness.flow.error()).toBe("no-saved-account")
    expect(harness.flow.pending()).toBeNull()
    expect(harness.ports.listen).not.toHaveBeenCalled()
  })

  it("rejects a different client id on a saved sign-in", async () => {
    const harness = makeFlow({}, { registration: SAVED, grant: grant() })
    await harness.flow.start("saved")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_other" }),
    )
    expect(outcome).toEqual({ ok: false, code: "client-id-mismatch" })
    expect(harness.flow.error()).toBe("client-id-mismatch")
    expect(harness.ports.exchangeCode).not.toHaveBeenCalled()
    expect(harness.flow.pending()).toBeNull()
    expect(harness.handles[0]?.close).toHaveBeenCalled()
  })

  it("rejects a different subject on a saved sign-in", async () => {
    const harness = makeFlow(
      {
        verifyIdToken: vi.fn(async () => ({ ...CLAIMS, sub: "subject-other" })),
      },
      { registration: SAVED, grant: grant() },
    )
    await harness.flow.start("saved")
    const outcome = await harness.flow.complete(callback({ code: "code-1", state: "state-1" }))
    expect(outcome).toEqual({ ok: false, code: "account-mismatch" })
    expect(harness.flow.error()).toBe("account-mismatch")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(grant()))
    expect(harness.flow.pending()).toBeNull()
  })

  it("requires an issued client id for a new registration", async () => {
    for (const clientId of [undefined, DYNAMIC_CLIENT_ID]) {
      const harness = makeFlow()
      await harness.flow.start("new")
      const params: Record<string, string> = { code: "code-1", state: "state-1" }
      if (clientId !== undefined) params.client_id = clientId
      const outcome = await harness.flow.complete(callback(params))
      expect(outcome).toEqual({ ok: false, code: "registration-incomplete" })
      expect(harness.ports.exchangeCode).not.toHaveBeenCalled()
      expect(harness.flow.pending()).toBeNull()
    }
  })

  it("keeps the attempt when the state does not match", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "wrong", client_id: "oaiapp_issued" }),
    )
    expect(outcome).toEqual({ ok: false, code: "state-mismatch" })
    expect(harness.flow.error()).toBe("state-mismatch")
    expect(harness.flow.pending()).not.toBeNull()
    expect(harness.ports.exchangeCode).not.toHaveBeenCalled()
    expect(harness.handles[0]?.close).not.toHaveBeenCalled()
  })

  it("keeps the attempt when the pasted url is invalid", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    expect(await harness.flow.complete("not a callback")).toEqual({
      ok: false,
      code: "callback-invalid",
    })
    expect(harness.flow.pending()).not.toBeNull()
    expect(harness.flow.error()).toBe("callback-invalid")
  })

  it("ends the attempt on an authorization error after checking state", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    expect(
      await harness.flow.complete(callback({ state: "state-1", error: "access_denied" })),
    ).toEqual({ ok: false, code: "authorization-denied" })
    expect(harness.ports.exchangeCode).not.toHaveBeenCalled()
    expect(harness.flow.pending()).toBeNull()
    expect(harness.handles[0]?.close).toHaveBeenCalled()

    const other = makeFlow()
    await other.flow.start("new")
    expect(await other.flow.complete(callback({ state: "wrong", error: "access_denied" }))).toEqual(
      { ok: false, code: "state-mismatch" },
    )
  })

  it("expires an attempt from its timer after thirty minutes", async () => {
    vi.useFakeTimers()
    const harness = makeFlow()
    await harness.flow.start("new")
    expect(harness.flow.pending()).not.toBeNull()
    harness.setNow(NOW + ATTEMPT_TTL_MS)
    await vi.advanceTimersByTimeAsync(ATTEMPT_TTL_MS)
    expect(harness.flow.pending()).toBeNull()
    expect(harness.flow.error()).toBe("attempt-expired")
    expect(harness.handles[0]?.close).toHaveBeenCalled()
    expect(
      await harness.flow.complete(
        callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
      ),
    ).toEqual({ ok: false, code: "attempt-expired" })
  })

  it("replaces a pending attempt when sign-in starts again", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    await harness.flow.start("new")
    expect(harness.handles[0]?.close).toHaveBeenCalled()
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("state")).toBe("state-2")
    expect(harness.flow.pending()?.listening).toBe(true)
  })

  it("stays usable by paste when the listener port is taken", async () => {
    const harness = makeFlow({
      listen: vi.fn(async () => {
        throw Object.assign(new Error("address in use"), { code: "EADDRINUSE" })
      }),
    })
    expect(await harness.flow.start("new")).toEqual({ ok: true })
    expect(harness.flow.pending()?.listening).toBe(false)
    expect(harness.flow.pending()?.authorizeUrl).toContain("client_id=dynamic_agent_client")
    expect(
      await harness.flow.complete(
        callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
      ),
    ).toEqual({ ok: true })
  })

  it("lets only the first callback win", async () => {
    const gate = deferred<ExchangeTokens>()
    const exchangeCode = vi.fn(async () => gate.promise)
    const harness = makeFlow({ exchangeCode })
    await harness.flow.start("new")
    const url = callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" })
    const first = harness.flow.complete(url)
    const second = harness.flow.complete(url)
    expect(await second).toEqual({ ok: false, code: "no-pending-sign-in" })
    gate.resolve(TOKENS)
    expect(await first).toEqual({ ok: true })
    expect(exchangeCode).toHaveBeenCalledTimes(1)
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
    expect(harness.flow.error()).toBeNull()
  })

  it("reports the completing state while a completion runs", async () => {
    const gate = deferred<ExchangeTokens>()
    const harness = makeFlow({ exchangeCode: vi.fn(async () => gate.promise) })
    await harness.flow.start("new")
    const completion = harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    expect(harness.flow.completing()).toBe(true)
    expect(harness.flow.pending()).toBeNull()
    gate.resolve(TOKENS)
    expect(await completion).toEqual({ ok: true })
    expect(harness.flow.completing()).toBe(false)
  })

  it("does not abort a newer attempt when an older completion commits", async () => {
    const write = writeGate()
    const secondStarted = deferred<void>()
    const secondGate = deferred<ExchangeTokens>()
    let exchangeCalls = 0
    let secondSignal: AbortSignal | undefined
    const harness = makeFlow({
      exchangeCode: vi.fn(async (_input, signal) => {
        exchangeCalls += 1
        if (exchangeCalls === 1) return TOKENS
        secondSignal = signal
        secondStarted.resolve()
        return secondGate.promise
      }),
    })
    harness.credentials.setBeforeWrite(() => write.wait())
    await harness.flow.start("new")
    const firstState =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    const first = harness.flow.complete(
      callback({ code: "code-1", state: firstState, client_id: "oaiapp_issued" }),
    )
    await write.entered
    await harness.flow.start("new")
    const secondState =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    const second = harness.flow.complete(
      callback({ code: "code-1", state: secondState, client_id: "oaiapp_issued" }),
    )
    await secondStarted.promise
    expect(secondSignal?.aborted).toBe(false)
    write.release()
    expect(await first).toEqual({ ok: true })
    expect(secondSignal?.aborted).toBe(false)
    secondGate.resolve({ ...TOKENS, accessToken: "b-access", refreshToken: "b-refresh" })
    expect(await second).toEqual({ ok: true })
    expect(harness.onSignedIn).toHaveBeenCalledTimes(2)
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord(
        grant({
          accessToken: "b-access",
          refreshToken: "b-refresh",
          clientId: "oaiapp_issued",
          idToken: "new-id-token",
        }),
      ),
    )
  })

  it("returns ok and refreshes models when cancel happens after the grant commit", async () => {
    const save = writeGate()
    const harness = makeFlow({}, { beforeSaveRegistration: () => save.wait() })
    await harness.flow.start("new")
    const state =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    const completion = harness.flow.complete(
      callback({ code: "code-1", state, client_id: "oaiapp_issued" }),
    )
    await save.entered
    await harness.flow.cancel()
    save.release()
    expect(await completion).toEqual({ ok: true })
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord(
        grant({
          accessToken: "new-access",
          refreshToken: "new-refresh",
          clientId: "oaiapp_issued",
          idToken: "new-id-token",
        }),
      ),
    )
    expect(harness.flow.error()).toBeNull()
    expect(harness.flow.pending()).toBeNull()
  })

  it("does not refresh models when sign-out happens after the grant commit", async () => {
    const save = writeGate()
    const harness = makeFlow({}, { beforeSaveRegistration: () => save.wait() })
    await harness.flow.start("new")
    const state =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    const completion = harness.flow.complete(
      callback({ code: "code-1", state, client_id: "oaiapp_issued" }),
    )
    await save.entered
    const signingOut = harness.account.signOut()
    await harness.flow.cancel()
    save.release()
    expect(await completion).toEqual({ ok: false, code: "no-pending-sign-in" })
    await signingOut
    expect(harness.onSignedIn).not.toHaveBeenCalled()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_issued",
      subject: "subject-1",
      email: "user@example.com",
    })
    expect(harness.expired()).toBe(false)
  })

  it("returns ok when registration cannot be saved after the grant commit", async () => {
    let fail = true
    const harness = makeFlow(
      {},
      {
        registration: SAVED,
        beforeSaveRegistration: async () => {
          if (fail) throw new Error("disk")
        },
      },
    )
    await harness.flow.start("new")
    const state =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    expect(
      await harness.flow.complete(callback({ code: "code-1", state, client_id: "oaiapp_issued" })),
    ).toEqual({ ok: true })
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true)
    expect(harness.registration()).toEqual(SAVED)
    fail = false
    await harness.account.signOut()
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_issued",
      subject: "subject-1",
      email: "user@example.com",
    })
  })

  it("returns ok when the expired flag cannot be cleared after the grant commit", async () => {
    const harness = makeFlow(
      {},
      {
        beforeSetExpired: async () => {
          throw new Error("disk")
        },
      },
    )
    await harness.flow.start("new")
    const state =
      new URL(harness.flow.pending()?.authorizeUrl ?? "").searchParams.get("state") ?? ""
    expect(
      await harness.flow.complete(callback({ code: "code-1", state, client_id: "oaiapp_issued" })),
    ).toEqual({ ok: true })
    expect(harness.onSignedIn).toHaveBeenCalledTimes(1)
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true)
  })

  it("keeps the verified registration when plan usage is not granted", async () => {
    const harness = makeFlow({
      exchangeCode: vi.fn(async () => ({ ...TOKENS, scopes: ["openid", "email"] })),
    })
    await harness.flow.start("new")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    expect(outcome).toEqual({ ok: false, code: "plan-not-granted" })
    expect(harness.flow.error()).toBe("plan-not-granted")
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_issued",
      subject: "subject-1",
      email: "user@example.com",
    })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.onSignedIn).not.toHaveBeenCalled()
    expect(harness.flow.pending()).toBeNull()

    await harness.flow.start("saved")
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_issued")
  })

  it("leaves a valid grant and its hints untouched when plan usage is not granted", async () => {
    const harness = makeFlow(
      { exchangeCode: vi.fn(async () => ({ ...TOKENS, scopes: ["openid", "email"] })) },
      { registration: SAVED, grant: grant() },
    )
    await harness.flow.start("saved")
    const outcome = await harness.flow.complete(callback({ code: "code-1", state: "state-1" }))
    expect(outcome).toEqual({ ok: false, code: "plan-not-granted" })
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(grant()))
    expect(harness.registration()).toEqual(SAVED)
    expect(harness.onSignedIn).not.toHaveBeenCalled()
    await harness.flow.start("saved")
    const url = new URL(harness.flow.pending()?.authorizeUrl ?? "")
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved")
    expect(url.searchParams.get("login_hint")).toBe("user@example.com")
    expect(url.searchParams.get("id_token_hint")).toBe("id-token")
  })

  it("stores no registration or tokens when the id token is invalid", async () => {
    const harness = makeFlow({
      verifyIdToken: vi.fn(async () => {
        throw new Error("bad token")
      }),
    })
    await harness.flow.start("new")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    expect(outcome).toEqual({ ok: false, code: "invalid-id-token" })
    expect(harness.registration()).toBeUndefined()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
  })

  it("stores nothing when the code exchange fails", async () => {
    const harness = makeFlow({
      exchangeCode: vi.fn(async () => {
        throw new Error("exchange failed")
      }),
    })
    await harness.flow.start("new")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    expect(outcome).toEqual({ ok: false, code: "token-exchange-failed" })
    expect(harness.registration()).toBeUndefined()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
  })

  it("reports a storage failure when the host id cannot be read", async () => {
    const harness = makeFlow({
      hostId: vi.fn(async () => {
        throw new Error("disk")
      }),
    })
    expect(await harness.flow.start("new")).toEqual({ ok: false, code: "storage-failed" })
    expect(harness.flow.error()).toBe("storage-failed")
    expect(harness.flow.pending()).toBeNull()
  })

  it("reports a storage failure when the saved grant cannot be read", async () => {
    const harness = makeFlow(
      { grant: vi.fn(async () => ({ kind: "unavailable" as const })) },
      { registration: SAVED, grant: grant() },
    )
    expect(await harness.flow.start("saved")).toEqual({ ok: false, code: "storage-failed" })
    expect(harness.flow.error()).toBe("storage-failed")
    expect(harness.flow.pending()).toBeNull()
  })

  it("reports a storage failure when the completion write fails", async () => {
    const harness = makeFlow({
      completeSignIn: async () => "storage-failed",
    })
    await harness.flow.start("new")
    const outcome = await harness.flow.complete(
      callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
    )
    expect(outcome).toEqual({ ok: false, code: "storage-failed" })
    expect(harness.flow.error()).toBe("storage-failed")
  })

  it("writes nothing when cancel, sign-out, a new start or stop happens during completion", async () => {
    for (const action of ["cancel", "sign-out", "new-start", "stop"] as const) {
      const gate = deferred<ExchangeTokens>()
      const harness = makeFlow({ exchangeCode: vi.fn(async () => gate.promise) })
      await harness.flow.start("new")
      const completion = harness.flow.complete(
        callback({ code: "code-1", state: "state-1", client_id: "oaiapp_issued" }),
      )
      if (action === "cancel") await harness.flow.cancel()
      if (action === "sign-out") {
        await harness.flow.cancel()
        await harness.account.signOut()
      }
      if (action === "new-start") await harness.flow.start("new")
      if (action === "stop") await harness.flow.dispose()
      gate.resolve(TOKENS)
      expect(await completion).toEqual({ ok: false, code: "no-pending-sign-in" })
      expect(harness.registration()).toBeUndefined()
      expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
      expect(harness.expired()).toBe(false)
      expect(harness.onSignedIn).not.toHaveBeenCalled()
      expect(harness.flow.completing()).toBe(false)
      if (action === "new-start") expect(harness.flow.pending()).not.toBeNull()
    }
  })

  it("leaves no attempt when cancel or sign-out happens while start waits for the host id", async () => {
    for (const action of ["cancel", "sign-out"] as const) {
      const gate = deferred<string>()
      const harness = makeFlow({ hostId: vi.fn(() => gate.promise) })
      const starting = harness.flow.start("new")
      await vi.waitFor(() => expect(harness.ports.hostId).toHaveBeenCalled())
      await harness.flow.cancel()
      if (action === "sign-out") await harness.account.signOut()
      gate.resolve(HOST_ID)
      expect(await starting).toEqual({ ok: false, code: "no-pending-sign-in" })
      expect(harness.flow.pending()).toBeNull()
      expect(harness.ports.listen).not.toHaveBeenCalled()
      expect(harness.flow.error()).toBeNull()
    }
  })

  it("closes a late listener when cancel, sign-out, stop or a newer start wins while listening", async () => {
    for (const action of ["cancel", "sign-out", "stop", "new-start"] as const) {
      const first = deferred<LoopbackHandle>()
      const second = deferred<LoopbackHandle>()
      let call = 0
      const listen = vi.fn(() => {
        call += 1
        return call === 1 ? first.promise : second.promise
      })
      const harness = makeFlow({ listen })
      const starting = harness.flow.start("new")
      await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(1))
      const handle1 = listenerHandle()
      let starting2: Promise<{ ok: boolean; code?: string }> | undefined
      if (action === "cancel") await harness.flow.cancel()
      if (action === "sign-out") {
        await harness.flow.cancel()
        await harness.account.signOut()
      }
      if (action === "stop") await harness.flow.dispose()
      if (action === "new-start") starting2 = harness.flow.start("new")
      first.resolve(handle1)
      expect(await starting).toEqual({ ok: false, code: "no-pending-sign-in" })
      expect(handle1.close).toHaveBeenCalled()
      if (action === "new-start") {
        const handle2 = listenerHandle()
        second.resolve(handle2)
        expect(await starting2).toEqual({ ok: true })
        expect(harness.flow.pending()?.listening).toBe(true)
        expect(handle2.close).not.toHaveBeenCalled()
        await harness.flow.cancel()
      } else {
        expect(harness.flow.pending()).toBeNull()
      }
    }
  })

  it("closes the listener on cancel and dispose and raises the epoch on dispose", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    const epoch = harness.account.epoch()
    await harness.flow.cancel()
    expect(harness.flow.pending()).toBeNull()
    expect(harness.handles[0]?.close).toHaveBeenCalled()
    expect(harness.flow.error()).toBeNull()

    await harness.flow.start("new")
    await harness.flow.dispose()
    expect(harness.flow.pending()).toBeNull()
    expect(harness.handles[1]?.close).toHaveBeenCalled()
    expect(harness.account.epoch()).toBeGreaterThan(epoch)
  })

  it("clears a previous error when a new attempt starts", async () => {
    const harness = makeFlow()
    await harness.flow.start("new")
    await harness.flow.complete("not a callback")
    expect(harness.flow.error()).toBe("callback-invalid")
    await harness.flow.start("new")
    expect(harness.flow.error()).toBeNull()
  })
})
