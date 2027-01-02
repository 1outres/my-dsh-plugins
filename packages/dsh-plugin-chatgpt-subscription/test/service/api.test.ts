import { describe, expect, it, vi } from "vitest"
import type { GrantRead } from "../../src/account/state"
import type {
  Grant,
  ModelsErrorCode,
  PendingSignIn,
  Registration,
  SignInAccount,
  SignInErrorCode,
  SignInOutcome,
} from "../../src/contract"
import type { CatalogSnapshot } from "../../src/models/schema"
import {
  cancelSubscriptionSignIn,
  completeSubscriptionSignIn,
  refreshSubscriptionModels,
  type SubscriptionServiceDeps,
  signOutSubscription,
  startSubscriptionSignIn,
  subscriptionStatus,
} from "../../src/service/api"

const PENDING: PendingSignIn = {
  authorizeUrl: "https://auth.openai.com/authorize?state=1",
  listening: true,
  expiresAt: 1_700_001_800_000,
}
const REGISTRATION: Registration = {
  clientId: "oaiapp_1",
  subject: "subject-1",
  email: "user@example.com",
}
const GRANT: Grant = {
  accessToken: "access",
  refreshToken: "refresh",
  clientId: "oaiapp_1",
  subject: "subject-1",
  email: "user@example.com",
  expiresAt: 1_700_003_600_000,
  scopes: ["openid", "chatgpt.tokens.use.direct"],
}
const CATALOG: CatalogSnapshot = {
  models: [
    {
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      contextWindow: 272_000,
      input: ["text"],
      reasoning: false,
    },
  ],
  hidden: [{ id: "old", name: "Old", reason: "unknown-context-window" }],
  updatedAt: 1_700_000_000_000,
}

function setup(
  options: {
    registration?: Registration
    grantRead?: GrantRead
    expired?: boolean
    revocationUnconfirmed?: boolean
    pending?: PendingSignIn | null
    error?: SignInErrorCode | null
    completing?: boolean
    catalog?: CatalogSnapshot
    modelsError?: ModelsErrorCode | null
    startOutcome?: SignInOutcome
    completeOutcome?: SignInOutcome
    startThrows?: Error
    completeThrows?: Error
    signOutThrows?: Error
  } = {},
) {
  let pending = options.pending ?? null
  let error = options.error ?? null
  let completing = options.completing ?? false
  let grantRead: GrantRead = options.grantRead ?? { kind: "absent" }
  let expired = options.expired ?? false
  let revocationUnconfirmed = options.revocationUnconfirmed ?? false
  let snapshot = options.catalog
  let modelsError = options.modelsError ?? null
  const flow = {
    pending: vi.fn(() => pending),
    error: vi.fn(() => error),
    completing: vi.fn(() => completing),
    fail: vi.fn((code: SignInErrorCode) => {
      error = code
    }),
    start: vi.fn(async (_account: SignInAccount): Promise<SignInOutcome> => {
      if (options.startThrows !== undefined) throw options.startThrows
      return options.startOutcome ?? { ok: true }
    }),
    complete: vi.fn(async (_url: string): Promise<SignInOutcome> => {
      if (options.completeThrows !== undefined) throw options.completeThrows
      return options.completeOutcome ?? { ok: true }
    }),
    cancel: vi.fn(async () => {
      pending = null
      completing = false
      error = null
    }),
    setPending: (value: PendingSignIn | null) => {
      pending = value
    },
    setCompleting: (value: boolean) => {
      completing = value
    },
  }
  const store = {
    registration: vi.fn(async () => options.registration),
    session: vi.fn(async () => ({ expired, revocationUnconfirmed })),
  }
  const catalog = {
    current: vi.fn(() => snapshot),
    error: vi.fn(() => modelsError),
    refresh: vi.fn(async () => {}),
    clear: vi.fn(async () => {
      snapshot = undefined
      modelsError = null
    }),
  }
  const account = {
    grant: vi.fn(async () => grantRead),
    storageFailed: vi.fn(() => false),
    signOut: vi.fn(async () => {
      if (options.signOutThrows !== undefined) throw options.signOutThrows
      grantRead = { kind: "absent" }
      expired = false
      revocationUnconfirmed = false
      snapshot = undefined
      modelsError = null
    }),
  }
  const deps: SubscriptionServiceDeps = {
    store: store as never,
    account: account as never,
    flow: flow as never,
    catalog: catalog as never,
  }
  return { deps, flow, store, account, catalog }
}

describe("subscription service api", () => {
  it("reports signed-out status with an empty catalog", async () => {
    const harness = setup()
    expect(await subscriptionStatus(harness.deps)).toEqual({
      state: "signed-out",
      email: null,
      pending: null,
      completing: false,
      hasSavedAccount: false,
      models: [],
      hiddenModels: [],
      modelsError: null,
      lastError: null,
      notice: null,
    })
  })

  it("reports signing-in status with the pending attempt", async () => {
    const harness = setup({
      registration: REGISTRATION,
      pending: PENDING,
      catalog: CATALOG,
      modelsError: "models-refresh-failed",
      error: "state-mismatch",
    })
    expect(await subscriptionStatus(harness.deps)).toEqual({
      state: "signing-in",
      email: "user@example.com",
      pending: PENDING,
      completing: false,
      hasSavedAccount: true,
      models: [{ id: "gpt-6.3-astra", name: "GPT-6.3-Astra" }],
      hiddenModels: [{ id: "old", name: "Old", reason: "unknown-context-window" }],
      modelsError: "models-refresh-failed",
      lastError: "state-mismatch",
      notice: null,
    })
  })

  it("keeps signing-in while a completion runs", async () => {
    const harness = setup({
      registration: REGISTRATION,
      completing: true,
      grantRead: { kind: "valid", grant: GRANT },
    })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signing-in")
    expect(status.completing).toBe(true)
    expect(status.pending).toBeNull()
  })

  it("reports signed-in status with the saved account", async () => {
    const harness = setup({
      registration: REGISTRATION,
      grantRead: { kind: "valid", grant: GRANT },
      catalog: CATALOG,
    })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signed-in")
    expect(status.email).toBe("user@example.com")
    expect(status.hasSavedAccount).toBe(true)
  })

  it("shows the identity from the grant, not a stale registration", async () => {
    const harness = setup({
      registration: {
        clientId: "oaiapp_old",
        subject: "subject-old",
        email: "old@example.com",
      },
      grantRead: {
        kind: "valid",
        grant: { ...GRANT, clientId: "oaiapp_new", email: "new@example.com" },
      },
    })
    const status = await subscriptionStatus(harness.deps)
    expect(status.email).toBe("new@example.com")
  })

  it("has a saved account when only a valid grant exists", async () => {
    const harness = setup({ grantRead: { kind: "valid", grant: GRANT } })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signed-in")
    expect(status.hasSavedAccount).toBe(true)
  })

  it("reports storage-failed instead of rejecting when the grant read fails", async () => {
    const harness = setup()
    harness.account.grant.mockResolvedValueOnce({ kind: "unavailable" })
    const status = await subscriptionStatus(harness.deps)
    expect(status.lastError).toBe("storage-failed")
    harness.account.grant.mockRejectedValueOnce(new Error("disk"))
    const rejected = await subscriptionStatus(harness.deps)
    expect(rejected.lastError).toBe("storage-failed")
  })

  it("reports storage-failed when the registration or session read fails", async () => {
    const registrationFailure = setup()
    registrationFailure.store.registration.mockRejectedValueOnce(new Error("disk"))
    expect((await subscriptionStatus(registrationFailure.deps)).lastError).toBe("storage-failed")
    const sessionFailure = setup()
    sessionFailure.store.session.mockRejectedValueOnce(new Error("disk"))
    expect((await subscriptionStatus(sessionFailure.deps)).lastError).toBe("storage-failed")
  })

  it("reports storage-failed when the account reports a storage failure", async () => {
    const harness = setup({ grantRead: { kind: "valid", grant: GRANT } })
    harness.account.storageFailed.mockReturnValueOnce(true)
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signed-in")
    expect(status.lastError).toBe("storage-failed")
  })

  it("shows signed-in when a valid grant exists with a leftover expired flag", async () => {
    const harness = setup({ grantRead: { kind: "valid", grant: GRANT }, expired: true })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signed-in")
    expect(status.lastError).toBeNull()
  })

  it("reports the revocation notice as a notice rather than an error", async () => {
    const harness = setup({ revocationUnconfirmed: true })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("signed-out")
    expect(status.notice).toBe("revocation-unconfirmed")
    expect(status.lastError).toBeNull()
  })

  it("reports sign-in-expired status when tokens were removed after expiry", async () => {
    const harness = setup({ registration: REGISTRATION, expired: true })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("sign-in-expired")
    expect(status.hasSavedAccount).toBe(true)
  })

  it("reports an invalid stored grant instead of signing out", async () => {
    const harness = setup({ registration: REGISTRATION, grantRead: { kind: "invalid" } })
    const status = await subscriptionStatus(harness.deps)
    expect(status.state).toBe("sign-in-expired")
    expect(status.lastError).toBe("stored-sign-in-invalid")
  })

  it("keeps a newer sign-in error over the invalid stored grant", async () => {
    const harness = setup({
      registration: REGISTRATION,
      grantRead: { kind: "invalid" },
      error: "plan-not-granted",
    })
    const status = await subscriptionStatus(harness.deps)
    expect(status.lastError).toBe("plan-not-granted")
  })

  it("rejects an unknown sign-in account without starting a flow", async () => {
    const harness = setup()
    const status = await startSubscriptionSignIn(harness.deps, "other")
    expect(harness.flow.fail).toHaveBeenCalledWith("invalid-request")
    expect(harness.flow.start).not.toHaveBeenCalled()
    expect(status.lastError).toBe("invalid-request")
  })

  it("starts a sign-in for a valid account", async () => {
    const harness = setup()
    await startSubscriptionSignIn(harness.deps, "saved")
    expect(harness.flow.start).toHaveBeenCalledWith("saved")
  })

  it("reports an unexpected start failure", async () => {
    const harness = setup({ startThrows: new Error("boom") })
    const status = await startSubscriptionSignIn(harness.deps, "new")
    expect(harness.flow.fail).toHaveBeenCalledWith("sign-in-failed")
    expect(status.lastError).toBe("sign-in-failed")
  })

  it("rejects a non-string callback url", async () => {
    const harness = setup()
    const status = await completeSubscriptionSignIn(harness.deps, 42)
    expect(harness.flow.fail).toHaveBeenCalledWith("invalid-request")
    expect(harness.flow.complete).not.toHaveBeenCalled()
    expect(status.lastError).toBe("invalid-request")
  })

  it("completes a sign-in without refreshing models itself", async () => {
    const harness = setup({ completeOutcome: { ok: true } })
    await completeSubscriptionSignIn(harness.deps, "http://127.0.0.1:1455/auth/callback")
    expect(harness.flow.complete).toHaveBeenCalled()
    expect(harness.catalog.refresh).not.toHaveBeenCalled()
  })

  it("reports an unexpected complete failure", async () => {
    const harness = setup({ completeThrows: new Error("boom") })
    const status = await completeSubscriptionSignIn(
      harness.deps,
      "http://127.0.0.1:1455/auth/callback",
    )
    expect(harness.flow.fail).toHaveBeenCalledWith("sign-in-failed")
    expect(status.lastError).toBe("sign-in-failed")
  })

  it("cancels the pending sign-in", async () => {
    const harness = setup({ pending: PENDING })
    const status = await cancelSubscriptionSignIn(harness.deps)
    expect(harness.flow.cancel).toHaveBeenCalled()
    expect(status.pending).toBeNull()
  })

  it("signs out to signed-out with no expired flag and no old models error", async () => {
    const harness = setup({
      registration: REGISTRATION,
      grantRead: { kind: "valid", grant: GRANT },
      expired: true,
      catalog: CATALOG,
      modelsError: "models-refresh-failed",
    })
    const status = await signOutSubscription(harness.deps)
    expect(harness.flow.cancel).toHaveBeenCalled()
    expect(harness.account.signOut).toHaveBeenCalled()
    expect(harness.account.signOut.mock.invocationCallOrder[0]).toBeLessThan(
      harness.flow.cancel.mock.invocationCallOrder[0] ?? 0,
    )
    expect(status.state).toBe("signed-out")
    expect(status.completing).toBe(false)
    expect(status.modelsError).toBeNull()
    expect(status.lastError).toBeNull()
    expect(status.hasSavedAccount).toBe(true)
  })

  it("reports a storage failure during sign-out", async () => {
    const harness = setup({ signOutThrows: new Error("disk") })
    const status = await signOutSubscription(harness.deps)
    expect(harness.flow.fail).toHaveBeenCalledWith("storage-failed")
    expect(status.lastError).toBe("storage-failed")
  })

  it("forces a model refresh", async () => {
    const harness = setup()
    await refreshSubscriptionModels(harness.deps)
    expect(harness.catalog.refresh).toHaveBeenCalledWith(true)
  })
})
