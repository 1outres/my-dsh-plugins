import { describe, expect, it, vi } from "vitest"
import { AccountState, type AccountStatePorts } from "../../src/account/state"
import type { Grant, Registration, TokenSet } from "../../src/contract"
import { ACCOUNT_KEY } from "../../src/credentials/grant"
import type { RevocationInput, RevocationResult } from "../../src/oauth/revocation"
import { TokenRequestError } from "../../src/oauth/token"
import { createQueuedCredentialStore, grantRecord } from "../support/credential-store"

const NOW = 1_700_000_000_000
const SCOPES = ["openid", "chatgpt.tokens.use.direct"]
const REGISTRATION: Registration = {
  clientId: "oaiapp_1",
  subject: "subject-1",
  email: "user@example.com",
}

function grant(overrides: Partial<Grant> = {}): Grant {
  return {
    accessToken: "old-access",
    refreshToken: "old-refresh",
    clientId: "oaiapp_1",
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

function terminalError(): TokenRequestError {
  return new TokenRequestError("ChatGPT token request failed (invalid_grant)", {
    oauthError: "invalid_grant",
    status: 400,
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function gate() {
  const entered = deferred<void>()
  const release = deferred<void>()
  return {
    entered: entered.promise,
    release: release.resolve,
    wait: async () => {
      entered.resolve()
      await release.promise
    },
  }
}

function setup(
  options: {
    initial?: Grant | "invalid"
    registration?: Registration
    expired?: boolean
    now?: number
    refresh?: AccountStatePorts["refresh"]
    revoke?: (
      input: RevocationInput,
      options: { stillStored: () => Promise<boolean> },
    ) => Promise<RevocationResult>
    clearCatalog?: () => Promise<void>
    beforeSaveRegistration?: (registration: Registration) => Promise<void>
    saveRegistration?: (registration: Registration) => Promise<void>
    beforeSetExpired?: (expired: boolean) => Promise<void>
    setExpired?: (expired: boolean) => Promise<void>
    revocationUnconfirmed?: boolean
    setRevocationUnconfirmed?: (unconfirmed: boolean) => Promise<void>
    onChange?: () => void
  } = {},
) {
  const initial: Record<string, ReturnType<typeof grantRecord>> = {}
  if (options.initial === "invalid") initial[ACCOUNT_KEY] = grantRecord(grant({ accessToken: "" }))
  else if (options.initial !== undefined) initial[ACCOUNT_KEY] = grantRecord(options.initial)
  const credentials = createQueuedCredentialStore(initial)
  let registration = options.registration
  let expired = options.expired ?? false
  let revocationUnconfirmed = options.revocationUnconfirmed ?? false
  const store = {
    registration: vi.fn(async () => registration),
    saveRegistration: vi.fn(async (next: Registration) => {
      if (options.beforeSaveRegistration !== undefined) await options.beforeSaveRegistration(next)
      if (options.saveRegistration !== undefined) return options.saveRegistration(next)
      registration = next
    }),
    setExpired: vi.fn(async (value: boolean) => {
      if (options.beforeSetExpired !== undefined) await options.beforeSetExpired(value)
      if (options.setExpired !== undefined) return options.setExpired(value)
      expired = value
    }),
    setRevocationUnconfirmed: vi.fn(async (value: boolean) => {
      if (options.setRevocationUnconfirmed !== undefined) {
        return options.setRevocationUnconfirmed(value)
      }
      revocationUnconfirmed = value
    }),
  }
  const clearCatalog = vi.fn(options.clearCatalog ?? (async () => {}))
  const refresh = vi.fn(options.refresh ?? (async () => tokens()))
  const revoke = vi.fn(options.revoke ?? (async () => "confirmed" as const))
  const onChange = vi.fn(options.onChange ?? (() => {}))
  const state = new AccountState({
    credentials: credentials as never,
    store,
    clearCatalog,
    onChange,
    now: () => options.now ?? NOW,
    refresh,
    revoke,
  })
  return {
    state,
    credentials,
    store,
    clearCatalog,
    refresh,
    revoke,
    onChange,
    registration: () => registration,
    expired: () => expired,
    revocationUnconfirmed: () => revocationUnconfirmed,
  }
}

describe("account state", () => {
  it("raises the epoch and aborts the old request signal on every account change", async () => {
    const harness = setup()
    const first = harness.state.signal()
    expect(harness.state.epoch()).toBe(0)
    harness.state.beginSignIn()
    expect(harness.state.epoch()).toBe(1)
    expect(first.aborted).toBe(true)
    const second = harness.state.signal()
    harness.state.cancelSignIn()
    expect(harness.state.epoch()).toBe(2)
    expect(second.aborted).toBe(true)
    const third = harness.state.signal()
    await harness.state.stop()
    expect(harness.state.epoch()).toBe(3)
    expect(third.aborted).toBe(true)
    expect(harness.state.signal().aborted).toBe(false)
  })

  it("reads absent, valid, invalid and unavailable grants", async () => {
    expect(await setup().state.grant()).toEqual({ kind: "absent" })
    const valid = setup({ initial: grant() })
    expect(await valid.state.grant()).toEqual({ kind: "valid", grant: grant() })
    const invalid = setup({ initial: "invalid" })
    expect(await invalid.state.grant()).toEqual({ kind: "invalid" })
    const failing = setup()
    failing.credentials.readRecord.mockRejectedValueOnce(new Error("disk"))
    expect(await failing.state.grant()).toEqual({ kind: "unavailable" })
  })

  it("returns a fresh access token without refreshing", async () => {
    const harness = setup({ initial: grant() })
    expect(await harness.state.accessToken()).toEqual({ kind: "token", accessToken: "old-access" })
    expect(harness.refresh).not.toHaveBeenCalled()
  })

  it("refreshes with the grant client id and keeps the identity in the merged grant", async () => {
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000, clientId: "oaiapp_from_grant" }),
      registration: { ...REGISTRATION, clientId: "oaiapp_registration" },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "token", accessToken: "new-access" })
    expect(harness.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: "old-refresh", clientId: "oaiapp_from_grant" }),
    )
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord({
        accessToken: "new-access",
        refreshToken: "new-refresh",
        clientId: "oaiapp_from_grant",
        subject: "subject-1",
        email: "user@example.com",
        idToken: "new-id",
        expiresAt: NOW + 3_600_000,
        scopes: SCOPES,
      }),
    )
  })

  it("keeps the old refresh and id tokens when the refresh omits them", async () => {
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        const next = tokens({ expiresAt: NOW + 3_600_000 })
        delete (next as { refreshToken?: string }).refreshToken
        delete (next as { idToken?: string }).idToken
        return next
      },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "token", accessToken: "new-access" })
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord({
        accessToken: "new-access",
        refreshToken: "old-refresh",
        clientId: "oaiapp_1",
        subject: "subject-1",
        email: "user@example.com",
        idToken: "old-id",
        expiresAt: NOW + 3_600_000,
        scopes: SCOPES,
      }),
    )
  })

  it("removes the grant and sets expired on a terminal refresh error", async () => {
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      registration: {
        clientId: "oaiapp_old",
        subject: "subject-old",
        email: "old@example.com",
      },
      refresh: async () => {
        throw terminalError()
      },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "terminal" })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual(REGISTRATION)
    expect(harness.expired()).toBe(true)
  })

  it("removes the grant and reports storage-failed when terminal cleanup cannot write the registration", async () => {
    let fail = true
    const oldRegistration = {
      clientId: "oaiapp_old",
      subject: "subject-old",
      email: "old@example.com",
    }
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      registration: oldRegistration,
      beforeSaveRegistration: async () => {
        if (fail) throw new Error("disk")
      },
      refresh: async () => {
        throw terminalError()
      },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "storage-failed" })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual(oldRegistration)
    expect(harness.expired()).toBe(true)
    expect(harness.state.storageFailed()).toBe(true)
    fail = false
    expect(await harness.state.accessToken()).toEqual({ kind: "missing" })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.state.storageFailed()).toBe(true)
  })

  it("keeps a newer grant when the failed refresh token is no longer stored", async () => {
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        harness.credentials.records.set(
          ACCOUNT_KEY,
          grantRecord(
            grant({
              accessToken: "account-2-access",
              refreshToken: "account-2-refresh",
              clientId: "oaiapp_2",
            }),
          ),
        )
        throw terminalError()
      },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "terminal" })
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord(
        grant({
          accessToken: "account-2-access",
          refreshToken: "account-2-refresh",
          clientId: "oaiapp_2",
        }),
      ),
    )
    expect(harness.expired()).toBe(false)
  })

  it("keeps a new sign-in that queued behind the failing refresh", async () => {
    const gateValue = deferred<void>()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        entered()
        await gateValue.promise
        throw terminalError()
      },
    })
    const pendingToken = harness.state.accessToken()
    await enteredPromise
    harness.state.beginSignIn()
    const epoch = harness.state.epoch()
    const newGrant = grant({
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
      grant: newGrant,
    })
    gateValue.resolve()
    expect(await pendingToken).toEqual({ kind: "terminal" })
    expect(await completion).toBe("saved")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    expect(harness.expired()).toBe(false)
  })

  it("keeps the credentials on a retryable refresh error", async () => {
    const failure = new TokenRequestError("ChatGPT token request failed (HTTP 503)", {
      status: 503,
      oauthError: "server_error",
    })
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        throw failure
      },
    })
    expect(await harness.state.accessToken()).toEqual({ kind: "retryable", error: failure })
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true)
    expect(harness.expired()).toBe(false)
  })

  it("reports a missing or invalid stored grant", async () => {
    expect(await setup().state.accessToken()).toEqual({ kind: "missing" })
    const invalid = setup({ initial: "invalid" })
    expect(await invalid.state.accessToken()).toEqual({ kind: "invalid" })
    expect(invalid.refresh).not.toHaveBeenCalled()
  })

  it("stores a rotated refresh token even after sign-in start, cancel or stop", async () => {
    for (const action of ["begin", "cancel", "stop"] as const) {
      const gateValue = deferred<TokenSet>()
      let signal: AbortSignal | undefined
      const harness = setup({
        initial: grant({ expiresAt: NOW + 1000 }),
        refresh: async (input) => {
          signal = input.signal
          return gateValue.promise
        },
      })
      const pending = harness.state.accessToken()
      await vi.waitFor(() => expect(signal).toBeDefined())
      let stopping: Promise<void> | undefined
      if (action === "begin") harness.state.beginSignIn()
      if (action === "cancel") harness.state.cancelSignIn()
      if (action === "stop") stopping = harness.state.stop()
      expect(signal?.aborted).toBe(false)
      gateValue.resolve(tokens())
      expect(await pending).toEqual({ kind: "missing" })
      await stopping
      expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
        grantRecord({
          accessToken: "new-access",
          refreshToken: "new-refresh",
          clientId: "oaiapp_1",
          subject: "subject-1",
          email: "user@example.com",
          idToken: "new-id",
          expiresAt: NOW + 3_600_000,
          scopes: SCOPES,
        }),
      )
    }
  })

  it("waits for a running refresh write when the plugin stops", async () => {
    const gateValue = deferred<TokenSet>()
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        entered()
        return gateValue.promise
      },
    })
    const pending = harness.state.accessToken()
    await enteredPromise
    let stopped = false
    const stopping = harness.state.stop().then(() => {
      stopped = true
    })
    await Promise.resolve()
    expect(stopped).toBe(false)
    gateValue.resolve(tokens())
    await stopping
    expect(stopped).toBe(true)
    await pending
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(
      grantRecord({
        accessToken: "new-access",
        refreshToken: "new-refresh",
        clientId: "oaiapp_1",
        subject: "subject-1",
        email: "user@example.com",
        idToken: "new-id",
        expiresAt: NOW + 3_600_000,
        scopes: SCOPES,
      }),
    )
  })

  it("saves registration, grant and the cleared expired flag on sign-in success", async () => {
    const harness = setup({ expired: true })
    const epoch = harness.state.epoch()
    const newGrant = grant({ accessToken: "new-access", refreshToken: "new-refresh" })
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: newGrant,
      }),
    ).toBe("saved")
    expect(harness.store.saveRegistration).toHaveBeenCalledWith(REGISTRATION)
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    expect(harness.expired()).toBe(false)
    expect(harness.state.epoch()).toBe(epoch + 1)
  })

  it("commits the grant and raises the epoch before the later writes", async () => {
    const registrationGate = gate()
    const harness = setup({
      saveRegistration: async () => {
        await registrationGate.wait()
      },
    })
    const epoch = harness.state.epoch()
    const newGrant = grant({ accessToken: "new-access", refreshToken: "new-refresh" })
    const completion = harness.state.completeSignIn({
      epoch,
      registration: REGISTRATION,
      grant: newGrant,
    })
    await registrationGate.entered
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    expect(harness.state.epoch()).toBe(epoch + 1)
    expect(harness.expired()).toBe(false)
    registrationGate.release()
    expect(await completion).toBe("saved")
  })

  it("writes nothing when cancel or a new start happens during the grant write", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const grantGate = gate()
      const harness = setup()
      harness.credentials.setBeforeModify(() => grantGate.wait())
      const epoch = harness.state.epoch()
      const completion = harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: grant(),
      })
      await grantGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      grantGate.release()
      expect(await completion).toBe("stale")
      expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
      expect(harness.store.saveRegistration).not.toHaveBeenCalled()
      expect(harness.store.setExpired).not.toHaveBeenCalled()
    }
  })

  it("does not bump the epoch or abort the newer attempt when an old completion commits", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const writeGate = gate()
      const harness = setup()
      harness.credentials.setBeforeWrite(() => writeGate.wait())
      const epoch = harness.state.epoch()
      const completion = harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: grant(),
      })
      await writeGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      const newerEpoch = harness.state.epoch()
      const newerSignal = harness.state.signal()
      writeGate.release()
      expect(await completion).toBe("saved")
      expect(harness.state.epoch()).toBe(newerEpoch)
      expect(newerSignal.aborted).toBe(false)
      expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(grant()))
      if (action === "begin") {
        const newerGrant = grant({
          accessToken: "newer-access",
          refreshToken: "newer-refresh",
          clientId: "oaiapp_2",
          subject: "subject-2",
          email: "second@example.com",
        })
        expect(
          await harness.state.completeSignIn({
            epoch: newerEpoch,
            registration: {
              clientId: "oaiapp_2",
              subject: "subject-2",
              email: "second@example.com",
            },
            grant: newerGrant,
          }),
        ).toBe("saved")
        expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newerGrant))
      }
    }
  })

  it("ends signed out when sign-out is queued behind a commit and writes registration from the grant", async () => {
    const writeGate = gate()
    const harness = setup({
      initial: grant({ clientId: "oaiapp_A", subject: "subject-A", email: "a@example.com" }),
      registration: REGISTRATION,
    })
    harness.credentials.setBeforeWrite(() => writeGate.wait())
    const epoch = harness.state.epoch()
    const newGrant = grant({
      accessToken: "b-access",
      refreshToken: "b-refresh",
      clientId: "oaiapp_B",
      subject: "subject-B",
      email: "b@example.com",
    })
    const completion = harness.state.completeSignIn({
      epoch,
      registration: { clientId: "oaiapp_B", subject: "subject-B", email: "b@example.com" },
      grant: newGrant,
    })
    await writeGate.entered
    const signingOut = harness.state.signOut()
    writeGate.release()
    expect(await completion).toBe("saved")
    await signingOut
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_B",
      subject: "subject-B",
      email: "b@example.com",
    })
    expect(harness.expired()).toBe(false)
    expect(harness.clearCatalog).toHaveBeenCalled()
  })

  it("treats a completion as done when cancel or a new start happens after the grant commit", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const registrationGate = gate()
      const harness = setup({
        saveRegistration: async () => {
          await registrationGate.wait()
        },
      })
      const epoch = harness.state.epoch()
      const newGrant = grant({ accessToken: "new-access", refreshToken: "new-refresh" })
      const completion = harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: newGrant,
      })
      await registrationGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      registrationGate.release()
      expect(await completion).toBe("saved")
      expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
      expect(harness.expired()).toBe(false)
    }
  })

  it("treats a completion as done when cancel or a new start happens during the expired write", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const expiredGate = gate()
      const harness = setup({
        setExpired: async () => {
          await expiredGate.wait()
        },
      })
      const epoch = harness.state.epoch()
      const newGrant = grant({ accessToken: "new-access", refreshToken: "new-refresh" })
      const completion = harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: newGrant,
      })
      await expiredGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      expiredGate.release()
      expect(await completion).toBe("saved")
      expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    }
  })

  it("leaves a valid existing grant and registration untouched when the new grant write fails", async () => {
    const harness = setup({
      initial: grant(),
      registration: REGISTRATION,
    })
    harness.credentials.setBeforeModify(async () => {
      throw new Error("disk")
    })
    const epoch = harness.state.epoch()
    const result = await harness.state.completeSignIn({
      epoch,
      registration: {
        clientId: "oaiapp_2",
        subject: "subject-2",
        email: "second@example.com",
      },
      grant: grant({
        accessToken: "account-2-access",
        refreshToken: "account-2-refresh",
        clientId: "oaiapp_2",
        subject: "subject-2",
        email: "second@example.com",
      }),
    })
    expect(result).toBe("storage-failed")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(grant()))
    expect(harness.registration()).toEqual(REGISTRATION)
    expect(harness.expired()).toBe(false)
    expect(harness.state.epoch()).toBe(epoch)
  })

  it("leaves a valid existing grant untouched when plan usage is not granted", async () => {
    const harness = setup({ initial: grant(), registration: REGISTRATION })
    const epoch = harness.state.epoch()
    const result = await harness.state.completeSignIn({
      epoch,
      registration: {
        clientId: "oaiapp_2",
        subject: "subject-2",
        email: "second@example.com",
      },
    })
    expect(result).toBe("saved")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(grant()))
    expect(harness.registration()).toEqual(REGISTRATION)
    expect(harness.store.saveRegistration).not.toHaveBeenCalled()
    expect(harness.expired()).toBe(false)
    expect(harness.state.epoch()).toBe(epoch)
  })

  it("saves only the verified registration when no valid grant exists", async () => {
    const harness = setup({ expired: true })
    const epoch = harness.state.epoch()
    expect(await harness.state.completeSignIn({ epoch, registration: REGISTRATION })).toBe("saved")
    expect(harness.store.saveRegistration).toHaveBeenCalledWith(REGISTRATION)
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.expired()).toBe(true)
    expect(harness.state.epoch()).toBe(epoch)
  })

  it("writes nothing when cancel or a new start happens before the registration write", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const readGate = gate()
      const harness = setup()
      harness.credentials.setBeforeRead(() => readGate.wait())
      const epoch = harness.state.epoch()
      const completion = harness.state.completeSignIn({ epoch, registration: REGISTRATION })
      await readGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      readGate.release()
      expect(await completion).toBe("stale")
      expect(harness.store.saveRegistration).not.toHaveBeenCalled()
      harness.credentials.setBeforeRead(undefined)
    }
  })

  it("treats the registration as done when cancel happens during the write", async () => {
    for (const action of ["cancel", "begin"] as const) {
      const registrationGate = gate()
      const harness = setup({
        saveRegistration: async () => {
          await registrationGate.wait()
        },
      })
      const epoch = harness.state.epoch()
      const completion = harness.state.completeSignIn({ epoch, registration: REGISTRATION })
      await registrationGate.entered
      if (action === "cancel") harness.state.cancelSignIn()
      else harness.state.beginSignIn()
      registrationGate.release()
      expect(await completion).toBe("saved")
      expect(harness.store.saveRegistration).toHaveBeenCalledWith(REGISTRATION)
    }
  })

  it("keeps a committed sign-in when a post-commit write fails and reports sign-out storage failure", async () => {
    let fail = true
    const harness = setup({
      initial: grant({ clientId: "oaiapp_A", subject: "subject-A", email: "a@example.com" }),
      registration: { clientId: "oaiapp_A", subject: "subject-A", email: "a@example.com" },
      beforeSaveRegistration: async () => {
        if (fail) throw new Error("disk")
      },
    })
    const epoch = harness.state.epoch()
    const newGrant = grant({
      accessToken: "b-access",
      refreshToken: "b-refresh",
      clientId: "oaiapp_B",
      subject: "subject-B",
      email: "b@example.com",
    })
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: { clientId: "oaiapp_B", subject: "subject-B", email: "b@example.com" },
        grant: newGrant,
      }),
    ).toBe("saved")
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_A",
      subject: "subject-A",
      email: "a@example.com",
    })
    await expect(harness.state.signOut()).rejects.toThrow("disk")
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_A",
      subject: "subject-A",
      email: "a@example.com",
    })
    expect(harness.state.storageFailed()).toBe(true)
    fail = false
    await harness.state.signOut()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_A",
      subject: "subject-A",
      email: "a@example.com",
    })
    expect(harness.state.storageFailed()).toBe(false)
    expect(harness.state.storageFailed()).toBe(false)
  })

  it("keeps the sign-in saved and the grant valid when clearing expired fails after commit", async () => {
    const harness = setup({
      expired: true,
      beforeSetExpired: async () => {
        throw new Error("disk")
      },
    })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({ epoch, registration: REGISTRATION, grant: grant() }),
    ).toBe("saved")
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(true)
    expect(harness.expired()).toBe(true)
    expect(harness.state.storageFailed()).toBe(false)
  })

  it("writes the registration from the grant identity before removing it on sign-out", async () => {
    const harness = setup({
      initial: grant({ clientId: "oaiapp_2", subject: "subject-2", email: "second@example.com" }),
      registration: REGISTRATION,
      expired: true,
    })
    const epoch = harness.state.epoch()
    await harness.state.signOut()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.registration()).toEqual({
      clientId: "oaiapp_2",
      subject: "subject-2",
      email: "second@example.com",
    })
    expect(harness.expired()).toBe(false)
    expect(harness.clearCatalog).toHaveBeenCalled()
    expect(harness.state.epoch()).toBe(epoch + 1)
  })

  it("deletes an invalid stored grant on sign-out", async () => {
    const harness = setup({ initial: "invalid" })
    expect(await harness.state.grant()).toEqual({ kind: "invalid" })
    await harness.state.signOut()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
  })

  it("waits for an in-flight refresh and revokes the newest refresh token on sign-out", async () => {
    let entered!: () => void
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve
    })
    let refreshSignal: AbortSignal | undefined
    const refreshGate = deferred<TokenSet>()
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async (input) => {
        refreshSignal = input.signal
        entered()
        return refreshGate.promise
      },
    })
    const pending = harness.state.accessToken()
    await enteredPromise
    let signedOut = false
    const signingOut = harness.state.signOut().then(() => {
      signedOut = true
    })
    await Promise.resolve()
    expect(signedOut).toBe(false)
    expect(harness.revoke).not.toHaveBeenCalled()
    refreshGate.resolve(tokens({ refreshToken: "rotated-refresh" }))
    expect(await pending).toEqual({ kind: "missing" })
    await signingOut
    expect(refreshSignal?.aborted).toBe(false)
    expect(harness.revoke).toHaveBeenCalledWith(
      { refreshToken: "rotated-refresh", clientId: "oaiapp_1" },
      expect.objectContaining({ stillStored: expect.any(Function) }),
    )
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.expired()).toBe(false)
  })

  it("signs out locally and sets the revocation notice when revocation is unconfirmed", async () => {
    const harness = setup({
      initial: grant(),
      revoke: async () => "unconfirmed",
    })
    await harness.state.signOut()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.revocationUnconfirmed()).toBe(true)
    expect(harness.expired()).toBe(false)
  })

  it("signs out locally and sets the notice when revocation throws", async () => {
    const harness = setup({
      initial: grant(),
      revoke: async () => {
        throw new Error("offline")
      },
    })
    await harness.state.signOut()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.revocationUnconfirmed()).toBe(true)
  })

  it("keeps an older revocation notice when sign-out revocation is confirmed", async () => {
    const harness = setup({ initial: grant(), revocationUnconfirmed: true })
    await harness.state.signOut()
    expect(harness.revocationUnconfirmed()).toBe(true)
  })

  it("revokes and removes the grant when sign-out cannot write the registration", async () => {
    const harness = setup({
      initial: grant(),
      beforeSaveRegistration: async () => {
        throw new Error("disk")
      },
    })
    await expect(harness.state.signOut()).rejects.toThrow("disk")
    expect(harness.revoke).toHaveBeenCalled()
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.expired()).toBe(false)
    expect(harness.clearCatalog).toHaveBeenCalled()
    expect(harness.state.storageFailed()).toBe(true)
  })

  it("removes the local tokens and reports a storage failure when the notice cannot be saved", async () => {
    const harness = setup({
      initial: grant(),
      revoke: async () => "unconfirmed",
      setRevocationUnconfirmed: async () => {
        throw new Error("disk")
      },
    })
    await expect(harness.state.signOut()).rejects.toThrow("disk")
    expect(harness.credentials.records.has(ACCOUNT_KEY)).toBe(false)
    expect(harness.state.storageFailed()).toBe(true)
  })

  it("revokes the old grant when a sign-in replaces it with another account", async () => {
    const oldGrant = grant({
      refreshToken: "old-refresh",
      clientId: "oaiapp_A",
      subject: "subject-A",
      email: "a@example.com",
    })
    const harness = setup({ initial: oldGrant })
    const epoch = harness.state.epoch()
    const newGrant = grant({
      accessToken: "b-access",
      refreshToken: "new-refresh",
      clientId: "oaiapp_B",
      subject: "subject-B",
      email: "b@example.com",
    })
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: { clientId: "oaiapp_B", subject: "subject-B", email: "b@example.com" },
        grant: newGrant,
      }),
    ).toBe("saved")
    expect(harness.revoke).toHaveBeenCalledWith(
      { refreshToken: "old-refresh", clientId: "oaiapp_A" },
      expect.objectContaining({ stillStored: expect.any(Function) }),
    )
    expect(harness.credentials.records.get(ACCOUNT_KEY)).toEqual(grantRecord(newGrant))
    expect(harness.revocationUnconfirmed()).toBe(false)
  })

  it("does not revoke when the same account signs in again with the same client id", async () => {
    const harness = setup({ initial: grant({ clientId: "oaiapp_1", subject: "subject-1" }) })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: REGISTRATION,
        grant: grant({ accessToken: "new-access", refreshToken: "new-refresh" }),
      }),
    ).toBe("saved")
    expect(harness.revoke).not.toHaveBeenCalled()
  })

  it("revokes when the same account signs in with another client id", async () => {
    const harness = setup({
      initial: grant({
        clientId: "oaiapp_1",
        subject: "subject-1",
        refreshToken: "old-refresh",
      }),
    })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: { clientId: "oaiapp_2", subject: "subject-1", email: "user@example.com" },
        grant: grant({
          clientId: "oaiapp_2",
          subject: "subject-1",
          refreshToken: "new-refresh",
        }),
      }),
    ).toBe("saved")
    expect(harness.revoke).toHaveBeenCalledWith(
      { refreshToken: "old-refresh", clientId: "oaiapp_1" },
      expect.anything(),
    )
  })

  it("sets the revocation notice when replacing another account's grant cannot be revoked", async () => {
    const harness = setup({
      initial: grant({
        clientId: "oaiapp_A",
        subject: "subject-A",
        email: "a@example.com",
      }),
      revoke: async () => "unconfirmed",
    })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: { clientId: "oaiapp_B", subject: "subject-B", email: "b@example.com" },
        grant: grant({
          clientId: "oaiapp_B",
          subject: "subject-B",
          email: "b@example.com",
        }),
      }),
    ).toBe("saved")
    expect(harness.revocationUnconfirmed()).toBe(true)
  })

  it("does not fail the sign-in when revocation throws", async () => {
    const harness = setup({
      initial: grant({
        clientId: "oaiapp_A",
        subject: "subject-A",
        email: "a@example.com",
      }),
      revoke: async () => {
        throw new Error("offline")
      },
    })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({
        epoch,
        registration: { clientId: "oaiapp_B", subject: "subject-B", email: "b@example.com" },
        grant: grant({
          clientId: "oaiapp_B",
          subject: "subject-B",
          email: "b@example.com",
        }),
      }),
    ).toBe("saved")
    expect(harness.revocationUnconfirmed()).toBe(true)
  })

  it("clears an older revocation notice when a sign-in commits", async () => {
    const harness = setup({ revocationUnconfirmed: true })
    const epoch = harness.state.epoch()
    expect(
      await harness.state.completeSignIn({ epoch, registration: REGISTRATION, grant: grant() }),
    ).toBe("saved")
    expect(harness.revocationUnconfirmed()).toBe(false)
  })

  it("announces a completed sign-in and a sign-out", async () => {
    const harness = setup({ initial: grant() })
    const epoch = harness.state.epoch()
    await harness.state.completeSignIn({ epoch, registration: REGISTRATION, grant: grant() })
    expect(harness.onChange).toHaveBeenCalledTimes(1)
    await harness.state.signOut()
    expect(harness.onChange).toHaveBeenCalledTimes(2)
  })

  it("announces the local cleanup after a failed terminal refresh", async () => {
    const harness = setup({
      initial: grant({ expiresAt: NOW + 1000 }),
      refresh: async () => {
        throw terminalError()
      },
    })
    await expect(harness.state.accessToken()).resolves.toEqual({ kind: "terminal" })
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })

  it("announces a sign-out that finishes locally with a storage failure", async () => {
    const harness = setup({
      initial: grant(),
      beforeSaveRegistration: async () => {
        throw new Error("disk")
      },
    })
    await expect(harness.state.signOut()).rejects.toThrow("disk")
    expect(harness.onChange).toHaveBeenCalledTimes(1)
  })
})
