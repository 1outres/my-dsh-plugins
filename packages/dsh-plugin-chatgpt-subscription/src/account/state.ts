import type { CredentialKey, CredentialRecord } from "@deepseek-ai/dsh-credentials"
import { type Grant, REFRESH_MARGIN_MS, type Registration, type TokenSet } from "../contract"
import { ACCOUNT_KEY, InvalidGrantRecordError, parseGrantRecord } from "../credentials/grant"
import type { RevocationInput, RevocationOptions, RevocationResult } from "../oauth/revocation"
import { TokenRequestError } from "../oauth/token"

export interface AccountCredentialPort {
  readRecord(key: CredentialKey): Promise<CredentialRecord | undefined>
  modifyRecord(
    key: CredentialKey,
    mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined>
  deleteRecord(key: CredentialKey): Promise<void>
}

export interface AccountStorePort {
  saveRegistration(registration: Registration): Promise<void>
  setExpired(expired: boolean): Promise<void>
  setRevocationUnconfirmed(unconfirmed: boolean): Promise<void>
}

export interface AccountStatePorts {
  readonly credentials: AccountCredentialPort
  readonly store: AccountStorePort
  readonly clearCatalog: () => Promise<void>
  readonly onChange?: () => void
  readonly now: () => number
  readonly refresh: (input: {
    refreshToken: string
    clientId: string
    signal: AbortSignal
  }) => Promise<TokenSet>
  readonly revoke: (input: RevocationInput, options: RevocationOptions) => Promise<RevocationResult>
}

export type GrantRead =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly grant: Grant }
  | { readonly kind: "invalid" }
  | { readonly kind: "unavailable" }

export type AccessTokenOutcome =
  | { readonly kind: "token"; readonly accessToken: string }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | { readonly kind: "terminal" }
  | { readonly kind: "storage-failed" }
  | { readonly kind: "retryable"; readonly error: TokenRequestError }

export interface CompletionWrite {
  readonly epoch: number
  readonly registration: Registration
  readonly grant?: Grant
}

export type CompletionResult = "saved" | "stale" | "storage-failed"

function mergeGrant(previous: Grant, refreshed: TokenSet): Grant {
  const idToken = refreshed.idToken ?? previous.idToken
  return {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? previous.refreshToken,
    clientId: previous.clientId,
    subject: previous.subject,
    email: previous.email,
    ...(idToken === undefined ? {} : { idToken }),
    expiresAt: refreshed.expiresAt,
    scopes: [...refreshed.scopes],
  }
}

function registrationOf(grant: Grant): Registration {
  return { clientId: grant.clientId, subject: grant.subject, email: grant.email }
}

export class AccountState {
  private epochValue = 0
  private signOutValue = 0
  private storageFailure = false
  private requestController = new AbortController()
  private refreshController = new AbortController()
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly ports: AccountStatePorts) {}

  epoch(): number {
    return this.epochValue
  }

  signal(): AbortSignal {
    return this.requestController.signal
  }

  signOutGeneration(): number {
    return this.signOutValue
  }

  storageFailed(): boolean {
    return this.storageFailure
  }

  beginSignIn(): void {
    this.bumpEpoch()
  }

  cancelSignIn(): void {
    this.bumpEpoch()
  }

  async stop(): Promise<void> {
    this.bumpEpoch()
    await this.chain
  }

  async grant(): Promise<GrantRead> {
    let record: CredentialRecord | undefined
    try {
      record = await this.ports.credentials.readRecord(ACCOUNT_KEY)
    } catch {
      return { kind: "unavailable" }
    }
    if (record === undefined) return { kind: "absent" }
    try {
      const grant = parseGrantRecord(record)
      return grant === undefined ? { kind: "absent" } : { kind: "valid", grant }
    } catch {
      return { kind: "invalid" }
    }
  }

  accessToken(): Promise<AccessTokenOutcome> {
    const epoch = this.epochValue
    return this.enqueue(async () => {
      let failedRefreshToken: string | undefined
      let record: CredentialRecord | undefined
      try {
        record = await this.ports.credentials.modifyRecord(ACCOUNT_KEY, async (current) => {
          if (current === undefined) return undefined
          const grant = parseGrantRecord(current)
          if (grant === undefined) return undefined
          if (grant.expiresAt - this.ports.now() >= REFRESH_MARGIN_MS) return undefined
          failedRefreshToken = grant.refreshToken
          const refreshed = await this.ports.refresh({
            refreshToken: grant.refreshToken,
            clientId: grant.clientId,
            signal: this.refreshController.signal,
          })
          return { kind: "grant", payload: mergeGrant(grant, refreshed) }
        })
      } catch (error) {
        if (error instanceof InvalidGrantRecordError) return { kind: "invalid" }
        if (error instanceof TokenRequestError) {
          if (error.terminal) {
            if (failedRefreshToken !== undefined) {
              const cleanup = await this.removeGrantIfRefreshToken(failedRefreshToken)
              if (cleanup === "storage-failed") return { kind: "storage-failed" }
            }
            return { kind: "terminal" }
          }
          if (this.epochValue !== epoch) return { kind: "missing" }
          return { kind: "retryable", error }
        }
        throw error
      }
      if (record === undefined) return { kind: "missing" }
      let grant: Grant | undefined
      try {
        grant = parseGrantRecord(record)
      } catch {
        return { kind: "invalid" }
      }
      if (grant === undefined) return { kind: "missing" }
      if (this.epochValue !== epoch) return { kind: "missing" }
      return { kind: "token", accessToken: grant.accessToken }
    })
  }

  completeSignIn(input: CompletionWrite): Promise<CompletionResult> {
    return this.enqueue(async () => {
      if (input.epoch !== this.epochValue) return "stale"
      if (input.grant === undefined) {
        const current = await this.currentGrantKind()
        if (current === "error") return "storage-failed"
        if (current === "valid") return "saved"
        if (input.epoch !== this.epochValue) return "stale"
        try {
          await this.ports.store.saveRegistration(input.registration)
        } catch {
          return "storage-failed"
        }
        this.ports.onChange?.()
        return "saved"
      }
      let previous: Grant | undefined
      let committed = false
      try {
        await this.ports.credentials.modifyRecord(ACCOUNT_KEY, async (current) => {
          if (this.epochValue !== input.epoch) return undefined
          if (current !== undefined) {
            try {
              previous = parseGrantRecord(current)
            } catch {
              previous = undefined
            }
          }
          committed = true
          return { kind: "grant", payload: input.grant }
        })
      } catch {
        return "storage-failed"
      }
      if (!committed) return "stale"
      if (this.epochValue === input.epoch) this.bumpEpoch()
      this.storageFailure = false
      try {
        await this.ports.store.saveRegistration(input.registration)
      } catch {}
      try {
        await this.ports.store.setExpired(false)
      } catch {}
      let revocationUnconfirmed = false
      if (
        previous !== undefined &&
        !(previous.subject === input.grant.subject && previous.clientId === input.grant.clientId)
      ) {
        revocationUnconfirmed = !(await this.revokeGrant(previous, async () => true))
      }
      try {
        await this.ports.store.setRevocationUnconfirmed(revocationUnconfirmed)
      } catch {}
      this.ports.onChange?.()
      return "saved"
    })
  }

  async signOut(): Promise<void> {
    this.signOutValue += 1
    this.bumpEpoch()
    await this.enqueue(async () => {
      let record: CredentialRecord | undefined
      try {
        record = await this.ports.credentials.readRecord(ACCOUNT_KEY)
      } catch (error) {
        this.storageFailure = true
        throw error
      }
      let grant: Grant | undefined
      if (record !== undefined) {
        try {
          grant = parseGrantRecord(record)
        } catch {
          grant = undefined
        }
      }
      let failure: unknown
      if (grant !== undefined) {
        try {
          await this.ports.store.saveRegistration(registrationOf(grant))
        } catch (error) {
          failure = error
        }
      }
      let revocationUnconfirmed = false
      if (grant !== undefined) {
        revocationUnconfirmed = !(await this.revokeGrant(grant, async () => {
          return (await this.storedGrantRefreshToken()) === grant.refreshToken
        }))
      }
      try {
        await this.ports.credentials.deleteRecord(ACCOUNT_KEY)
      } catch (error) {
        failure ??= error
      }
      try {
        await this.ports.store.setExpired(false)
      } catch (error) {
        failure ??= error
      }
      try {
        await this.ports.clearCatalog()
      } catch (error) {
        failure ??= error
      }
      if (grant !== undefined && revocationUnconfirmed) {
        try {
          await this.ports.store.setRevocationUnconfirmed(true)
        } catch (error) {
          failure ??= error
        }
      }
      if (failure !== undefined) {
        this.storageFailure = true
        this.ports.onChange?.()
        throw failure
      }
      this.storageFailure = false
      this.ports.onChange?.()
    })
  }

  private async currentGrantKind(): Promise<"valid" | "other" | "error"> {
    let record: CredentialRecord | undefined
    try {
      record = await this.ports.credentials.readRecord(ACCOUNT_KEY)
    } catch {
      return "error"
    }
    if (record === undefined) return "other"
    try {
      const grant = parseGrantRecord(record)
      return grant === undefined ? "other" : "valid"
    } catch {
      return "other"
    }
  }

  private async removeGrantIfRefreshToken(
    refreshToken: string,
  ): Promise<"done" | "storage-failed"> {
    let record: CredentialRecord | undefined
    try {
      record = await this.ports.credentials.readRecord(ACCOUNT_KEY)
    } catch {
      this.storageFailure = true
      return "storage-failed"
    }
    if (record === undefined) return "done"
    let grant: Grant | undefined
    try {
      grant = parseGrantRecord(record)
    } catch {
      return "done"
    }
    if (grant === undefined || grant.refreshToken !== refreshToken) return "done"
    let failed = false
    try {
      await this.ports.store.saveRegistration(registrationOf(grant))
    } catch {
      failed = true
    }
    try {
      await this.ports.credentials.deleteRecord(ACCOUNT_KEY)
    } catch {
      failed = true
    }
    try {
      await this.ports.store.setExpired(true)
    } catch {
      failed = true
    }
    if (failed) {
      this.storageFailure = true
      this.ports.onChange?.()
      return "storage-failed"
    }
    this.storageFailure = false
    this.ports.onChange?.()
    return "done"
  }

  private async storedGrantRefreshToken(): Promise<string | undefined> {
    try {
      const record = await this.ports.credentials.readRecord(ACCOUNT_KEY)
      if (record === undefined) return undefined
      return parseGrantRecord(record)?.refreshToken
    } catch {
      return undefined
    }
  }

  private async revokeGrant(grant: Grant, stillStored: () => Promise<boolean>): Promise<boolean> {
    try {
      const result = await this.ports.revoke(
        { refreshToken: grant.refreshToken, clientId: grant.clientId },
        { stillStored },
      )
      return result === "confirmed"
    } catch {
      return false
    }
  }

  private bumpEpoch(): void {
    this.epochValue += 1
    this.requestController.abort()
    this.requestController = new AbortController()
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}
