import type { CompletionResult, CompletionWrite, GrantRead } from "../account/state"
import {
  AGENT_NAME_HINT,
  ATTEMPT_TTL_MS,
  type AttemptSecrets,
  DYNAMIC_CLIENT_ID,
  type ExchangeTokens,
  type Grant,
  type IdTokenClaims,
  type LoopbackHandle,
  type PendingSignIn,
  REDIRECT_URI,
  REQUIRED_SCOPE,
  type Registration,
  type SignInAccount,
  type SignInErrorCode,
  type SignInOutcome,
} from "../contract"
import { buildAuthorizeUrl } from "./authorize"
import { parseCallbackUrl } from "./callback"

export interface SignInFlowPorts {
  now(): number
  epoch(): number
  signal(): AbortSignal
  beginSignIn(): void
  cancelSignIn(): void
  stop(): Promise<void>
  signOutGeneration(): number
  hostId(): Promise<string>
  registration(): Promise<Registration | undefined>
  grant(): Promise<GrantRead>
  completeSignIn(input: CompletionWrite): Promise<CompletionResult>
  exchangeCode(
    input: {
      code: string
      verifier: string
      redirectUri: string
      clientId: string
    },
    signal?: AbortSignal,
  ): Promise<ExchangeTokens>
  verifyIdToken(
    token: string,
    expected: { clientId: string; nonce: string },
    signal?: AbortSignal,
  ): Promise<IdTokenClaims>
  listen(onCallback: (callbackUrl: string) => Promise<boolean> | boolean): Promise<LoopbackHandle>
  generateSecrets(): AttemptSecrets
  onSignedIn(): Promise<void>
}

interface Attempt {
  readonly account: SignInAccount
  readonly state: string
  readonly nonce: string
  readonly verifier: string
  readonly clientId: string
  readonly expectedSubject: string | undefined
  readonly expiresAt: number
  readonly authorizeUrl: string
  listener: LoopbackHandle | undefined
  listening: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

function failure(code: SignInErrorCode): SignInOutcome {
  return { ok: false, code }
}

export class SignInFlow {
  private attempt: Attempt | undefined
  private lastError: SignInErrorCode | null = null
  private completingNow = false
  private startGeneration = 0
  private completionGeneration = 0

  constructor(private readonly ports: SignInFlowPorts) {}

  completing(): boolean {
    return this.completingNow
  }

  pending(): PendingSignIn | null {
    const attempt = this.attempt
    if (attempt === undefined) return null
    if (this.ports.now() >= attempt.expiresAt) {
      this.expireAttempt(attempt)
      return null
    }
    return {
      authorizeUrl: attempt.authorizeUrl,
      listening: attempt.listening,
      expiresAt: attempt.expiresAt,
    }
  }

  error(): SignInErrorCode | null {
    return this.lastError
  }

  fail(code: SignInErrorCode): void {
    this.lastError = code
  }

  async start(account: SignInAccount): Promise<SignInOutcome> {
    this.lastError = null
    if (account !== "saved" && account !== "new") {
      this.lastError = "invalid-request"
      return failure("invalid-request")
    }
    const generation = ++this.startGeneration
    this.completionGeneration += 1
    this.completingNow = false
    this.ports.beginSignIn()
    const previous = this.attempt
    this.attempt = undefined
    if (previous !== undefined) {
      this.clearTimer(previous)
      await this.closeListener(previous)
    }
    if (generation !== this.startGeneration) return failure("no-pending-sign-in")
    let identity:
      | {
          readonly clientId: string
          readonly subject: string
          readonly email: string | null
          readonly idToken?: string
        }
      | undefined
    let idTokenHint: string | undefined
    let loginHint: string | undefined
    try {
      if (account === "saved") {
        const grant = await this.ports.grant()
        if (generation !== this.startGeneration) return failure("no-pending-sign-in")
        if (grant.kind === "unavailable") {
          this.lastError = "storage-failed"
          return failure("storage-failed")
        }
        if (grant.kind === "valid") {
          identity = {
            clientId: grant.grant.clientId,
            subject: grant.grant.subject,
            email: grant.grant.email,
            ...(grant.grant.idToken === undefined ? {} : { idToken: grant.grant.idToken }),
          }
        } else {
          const registration = await this.ports.registration()
          if (generation !== this.startGeneration) return failure("no-pending-sign-in")
          if (registration === undefined) {
            this.lastError = "no-saved-account"
            return failure("no-saved-account")
          }
          identity = {
            clientId: registration.clientId,
            subject: registration.subject,
            email: registration.email,
          }
        }
        idTokenHint = identity.idToken
        loginHint = identity.email ?? undefined
      }
    } catch {
      if (generation !== this.startGeneration) return failure("no-pending-sign-in")
      this.lastError = "storage-failed"
      return failure("storage-failed")
    }
    let hostId: string
    try {
      hostId = await this.ports.hostId()
    } catch {
      if (generation !== this.startGeneration) return failure("no-pending-sign-in")
      this.lastError = "storage-failed"
      return failure("storage-failed")
    }
    if (generation !== this.startGeneration) return failure("no-pending-sign-in")
    const secrets = this.ports.generateSecrets()
    const authorizeUrl = buildAuthorizeUrl({
      clientId: identity?.clientId ?? DYNAMIC_CLIENT_ID,
      hostId,
      state: secrets.state,
      nonce: secrets.nonce,
      challenge: secrets.challenge,
      ...(account === "new" ? { agentNameHint: AGENT_NAME_HINT } : {}),
      ...(idTokenHint === undefined ? {} : { idTokenHint }),
      ...(loginHint === undefined ? {} : { loginHint }),
    })
    const attempt: Attempt = {
      account,
      state: secrets.state,
      nonce: secrets.nonce,
      verifier: secrets.verifier,
      clientId: identity?.clientId ?? DYNAMIC_CLIENT_ID,
      expectedSubject: identity?.subject,
      expiresAt: this.ports.now() + ATTEMPT_TTL_MS,
      authorizeUrl,
      listener: undefined,
      listening: false,
      timer: undefined,
    }
    this.attempt = attempt
    this.scheduleExpiry(attempt)
    let listener: LoopbackHandle | undefined
    try {
      listener = await this.ports.listen(async (callbackUrl) => {
        const outcome = await this.complete(callbackUrl)
        return outcome.ok
      })
    } catch {
      listener = undefined
    }
    if (generation !== this.startGeneration || this.attempt !== attempt) {
      if (listener !== undefined) await listener.close()
      if (this.attempt === attempt) {
        this.clearTimer(attempt)
        this.attempt = undefined
      }
      return failure("no-pending-sign-in")
    }
    attempt.listener = listener
    attempt.listening = listener?.listening ?? false
    return { ok: true }
  }

  async complete(callbackUrl: string): Promise<SignInOutcome> {
    if (this.completingNow) return failure("no-pending-sign-in")
    const attempt = this.attempt
    if (attempt === undefined) {
      if (this.lastError === "attempt-expired") return failure("attempt-expired")
      this.lastError = "no-pending-sign-in"
      return failure("no-pending-sign-in")
    }
    if (this.ports.now() >= attempt.expiresAt) {
      this.expireAttempt(attempt)
      return failure("attempt-expired")
    }
    const parsed = parseCallbackUrl(callbackUrl)
    if (!parsed.ok) {
      this.lastError = "callback-invalid"
      return failure("callback-invalid")
    }
    if (parsed.value.state !== attempt.state) {
      this.lastError = "state-mismatch"
      return failure("state-mismatch")
    }
    this.attempt = undefined
    this.clearTimer(attempt)
    const generation = ++this.completionGeneration
    this.completingNow = true
    const epoch = this.ports.epoch()
    const signal = this.ports.signal()
    const signOutAtStart = this.ports.signOutGeneration()
    try {
      await this.closeListener(attempt)
      if (parsed.value.error !== undefined) {
        return this.failCompletion(generation, "authorization-denied")
      }
      const code = parsed.value.code
      if (code === undefined) return this.failCompletion(generation, "callback-invalid")
      let exchangeClientId: string
      if (attempt.account === "new") {
        if (parsed.value.clientId === undefined || parsed.value.clientId === DYNAMIC_CLIENT_ID) {
          return this.failCompletion(generation, "registration-incomplete")
        }
        exchangeClientId = parsed.value.clientId
      } else {
        if (parsed.value.clientId !== undefined && parsed.value.clientId !== attempt.clientId) {
          return this.failCompletion(generation, "client-id-mismatch")
        }
        exchangeClientId = attempt.clientId
      }
      let tokens: ExchangeTokens
      try {
        tokens = await this.ports.exchangeCode(
          {
            code,
            verifier: attempt.verifier,
            redirectUri: REDIRECT_URI,
            clientId: exchangeClientId,
          },
          signal,
        )
      } catch {
        return this.failCompletion(generation, "token-exchange-failed")
      }
      if (this.completionGeneration !== generation) return failure("no-pending-sign-in")
      let claims: IdTokenClaims
      try {
        claims = await this.ports.verifyIdToken(
          tokens.idToken,
          { clientId: exchangeClientId, nonce: attempt.nonce },
          signal,
        )
      } catch {
        return this.failCompletion(generation, "invalid-id-token")
      }
      if (this.completionGeneration !== generation) return failure("no-pending-sign-in")
      if (attempt.expectedSubject !== undefined && claims.sub !== attempt.expectedSubject) {
        return this.failCompletion(generation, "account-mismatch")
      }
      const registration: Registration = {
        clientId: exchangeClientId,
        subject: claims.sub,
        email: claims.email,
      }
      if (!tokens.scopes.includes(REQUIRED_SCOPE)) {
        const result = await this.ports.completeSignIn({ epoch, registration })
        if (result === "stale") return failure("no-pending-sign-in")
        if (result === "storage-failed") {
          return this.failCompletion(generation, "storage-failed")
        }
        return this.failCompletion(generation, "plan-not-granted")
      }
      const grant: Grant = {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        clientId: exchangeClientId,
        subject: claims.sub,
        email: claims.email,
        idToken: tokens.idToken,
        expiresAt: tokens.expiresAt,
        scopes: [...tokens.scopes],
      }
      const result = await this.ports.completeSignIn({ epoch, registration, grant })
      if (result === "stale") return failure("no-pending-sign-in")
      if (result === "storage-failed") {
        return this.failCompletion(generation, "storage-failed")
      }
      if (this.ports.signOutGeneration() !== signOutAtStart) {
        return failure("no-pending-sign-in")
      }
      await this.ports.onSignedIn()
      if (this.ports.signOutGeneration() !== signOutAtStart) {
        return failure("no-pending-sign-in")
      }
      if (this.completionGeneration === generation) this.lastError = null
      return { ok: true }
    } catch {
      return this.failCompletion(generation, "sign-in-failed")
    } finally {
      if (this.completionGeneration === generation) this.completingNow = false
    }
  }

  async cancel(): Promise<void> {
    this.lastError = null
    this.startGeneration += 1
    this.completionGeneration += 1
    this.completingNow = false
    this.ports.cancelSignIn()
    const attempt = this.attempt
    this.attempt = undefined
    if (attempt !== undefined) {
      this.clearTimer(attempt)
      await this.closeListener(attempt)
    }
  }

  async dispose(): Promise<void> {
    this.startGeneration += 1
    this.completionGeneration += 1
    this.completingNow = false
    const attempt = this.attempt
    this.attempt = undefined
    if (attempt !== undefined) {
      this.clearTimer(attempt)
      await this.closeListener(attempt)
    }
    await this.ports.stop()
  }

  private failCompletion(generation: number, code: SignInErrorCode): SignInOutcome {
    if (this.completionGeneration !== generation) return failure("no-pending-sign-in")
    this.lastError = code
    return failure(code)
  }

  private scheduleExpiry(attempt: Attempt): void {
    const delay = Math.max(0, attempt.expiresAt - this.ports.now())
    attempt.timer = setTimeout(() => {
      if (this.attempt !== attempt) return
      if (this.ports.now() >= attempt.expiresAt) this.expireAttempt(attempt)
      else this.scheduleExpiry(attempt)
    }, delay)
    attempt.timer.unref?.()
  }

  private expireAttempt(attempt: Attempt): void {
    if (this.attempt !== attempt) return
    this.attempt = undefined
    this.clearTimer(attempt)
    this.lastError = "attempt-expired"
    void this.closeListener(attempt)
  }

  private clearTimer(attempt: Attempt): void {
    if (attempt.timer !== undefined) {
      clearTimeout(attempt.timer)
      attempt.timer = undefined
    }
  }

  private async closeListener(attempt: Attempt): Promise<void> {
    const listener = attempt.listener
    attempt.listener = undefined
    attempt.listening = false
    if (listener !== undefined) await listener.close()
  }
}
