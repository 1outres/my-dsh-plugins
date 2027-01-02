import type { ChatGPTSubscriptionAccount, UsageErrorCode, UsageStatus } from "../../shared/contract"
import { CodexError } from "../codex/errors"
import {
  type CodexLoginResult,
  type CodexLoginSession,
  type CodexReadResult,
  DEVICE_CODE_TTL_MS,
} from "../codex/gateway"
import type { Timers } from "../timers"
import {
  emailsMismatch,
  snapshotFromCodex,
  usageErrorCode,
  usageErrorCodeFromCodex,
} from "./status"
import { createUsageStatusStore, type UsageStatusStore } from "./store"

const ANSWER_MIN_INTERVAL_MS = 60_000
const POPOVER_MIN_INTERVAL_MS = 15_000

export interface UsageCodexGateway {
  read(): Promise<CodexReadResult>
  startLogin(signal?: AbortSignal): Promise<CodexLoginSession>
  logout(): Promise<void>
  clearLocalAuth(): Promise<void>
  dispose(): Promise<void>
}

export interface UsageEngineOptions {
  readonly account: ChatGPTSubscriptionAccount
  readonly gateway: UsageCodexGateway
  readonly timers: Timers
  readonly now: () => number
}

interface LoginAttempt {
  readonly controller: AbortController
  readonly started: Promise<void>
  readonly resolveStarted: () => void
  session?: CodexLoginSession
  timerStop?: () => void
  timedOut: boolean
}

type AccountCommandKind = "start" | "cancel" | "logout"

function baseStatus(chatgptEmail: string | null): UsageStatus {
  return {
    state: "signed-out",
    codexAccount: "unknown",
    codexEmail: null,
    chatgptEmail,
    accountMismatch: false,
    pendingLogin: null,
    snapshot: null,
    stale: false,
    lastLoginError: null,
    lastReadError: null,
    notice: null,
  }
}

function createLoginAttempt(): LoginAttempt {
  let resolveStarted: () => void = () => {}
  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve
  })
  return {
    controller: new AbortController(),
    started,
    resolveStarted,
    timedOut: false,
  }
}

export class UsageEngine {
  readonly #account: ChatGPTSubscriptionAccount
  readonly #gateway: UsageCodexGateway
  readonly #timers: Timers
  readonly #now: () => number
  readonly #store: UsageStatusStore = createUsageStatusStore()
  #status: UsageStatus | null = null
  #chatgptEmail: string | null = null
  #started = false
  #stopped = false
  #unsubscribeAccount: (() => void) | undefined
  #unsubscribeAnswer: (() => void) | undefined
  #lastReadAt: number | null = null
  #readPromise: Promise<void> | undefined
  #readEpoch: number | undefined
  #answerTimerStop: (() => void) | undefined
  #accountSequence = 0
  #commandQueue: (() => Promise<void>)[] = []
  #commandRunning = false
  #drainWaiters: (() => void)[] = []
  #activeLogin: LoginAttempt | undefined

  constructor(options: UsageEngineOptions) {
    this.#account = options.account
    this.#gateway = options.gateway
    this.#timers = options.timers
    this.#now = options.now
  }

  current(): UsageStatus | null {
    return this.#store.current()
  }

  subscribe(listener: () => void): () => void {
    return this.#store.subscribe(listener)
  }

  async start(): Promise<void> {
    if (this.#started || this.#stopped) return
    this.#started = true
    this.#unsubscribeAccount = this.#account.subscribe((email) => {
      this.#chatgptEmail = email
      if (this.#status !== null) this.#publish({ chatgptEmail: email })
    })
    this.#unsubscribeAnswer = this.#account.onAnswerEnded(() => this.#onAnswerEnded())
    this.#publish({
      state: "loading",
      codexAccount: "unknown",
      codexEmail: null,
      chatgptEmail: this.#chatgptEmail,
      pendingLogin: null,
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: null,
    })
    try {
      this.#chatgptEmail = await this.#account.currentEmail()
    } catch {
      this.#chatgptEmail = null
    }
    if (this.#status !== null) this.#publish({ chatgptEmail: this.#chatgptEmail })
    await this.#readShared()
  }

  async refresh(): Promise<UsageStatus | null> {
    if (this.#stopped) return this.current()
    await this.#readShared()
    return this.current()
  }

  async openPopover(): Promise<UsageStatus | null> {
    if (this.#stopped) return this.current()
    if (this.#lastReadAt === null || this.#now() - this.#lastReadAt > POPOVER_MIN_INTERVAL_MS) {
      await this.#readShared()
    }
    return this.current()
  }

  async startLogin(): Promise<UsageStatus | null> {
    if (this.#stopped) return this.current()
    const attempt = createLoginAttempt()
    const command = this.#enqueueAccountCommand(
      "start",
      async () => {
        if (this.#stopped) {
          attempt.resolveStarted()
          return
        }
        await this.#runLoginStart(attempt)
      },
      () => attempt.resolveStarted(),
    )
    void command.catch(() => {
      attempt.resolveStarted()
    })
    await attempt.started
    return this.current()
  }

  async cancelLogin(): Promise<UsageStatus | null> {
    if (this.#stopped) return this.current()
    if (this.#activeLogin === undefined) {
      const read = this.#readPromise
      if (read !== undefined) await read
      return this.current()
    }
    await this.#enqueueAccountCommand("cancel", async () => {})
    return this.current()
  }

  async logout(): Promise<UsageStatus | null> {
    if (this.#stopped) return this.current()
    await this.#enqueueAccountCommand("logout", async () => {
      if (this.#stopped) return
      await this.#performLogout()
    })
    return this.current()
  }

  async stop(): Promise<void> {
    if (this.#stopped) return
    this.#stopped = true
    this.#unsubscribeAccount?.()
    this.#unsubscribeAnswer?.()
    this.#unsubscribeAccount = undefined
    this.#unsubscribeAnswer = undefined
    this.#clearAnswerTimer()
    this.#accountSequence += 1
    this.#preemptActiveLogin()
    await this.#gateway.dispose()
    await this.#drainCommands()
    if (this.#readPromise !== undefined) await this.#readPromise
    if (this.current()?.state === "loading") {
      this.#publish({ state: "error", lastReadError: "process-exited" })
    }
  }

  #enqueueAccountCommand(
    kind: AccountCommandKind,
    run: () => Promise<void>,
    onSkip?: () => void,
  ): Promise<void> {
    this.#accountSequence += 1
    const sequence = this.#accountSequence
    this.#preemptActiveLogin()
    let resolveDone: () => void = () => {}
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    const task = async (): Promise<void> => {
      try {
        if (this.#stopped) {
          onSkip?.()
          return
        }
        if (kind === "start" && sequence !== this.#accountSequence) {
          onSkip?.()
          return
        }
        await run()
      } finally {
        resolveDone()
      }
    }
    this.#commandQueue.push(task)
    this.#pumpCommands()
    return done
  }

  #pumpCommands(): void {
    if (this.#commandRunning) return
    const task = this.#commandQueue.shift()
    if (task === undefined) {
      for (const resolve of this.#drainWaiters.splice(0)) resolve()
      return
    }
    this.#commandRunning = true
    void task()
      .catch(() => {})
      .finally(() => {
        this.#commandRunning = false
        this.#pumpCommands()
      })
  }

  #drainCommands(): Promise<void> {
    if (!this.#commandRunning && this.#commandQueue.length === 0) return Promise.resolve()
    return new Promise<void>((resolve) => {
      this.#drainWaiters.push(resolve)
    })
  }

  #preemptActiveLogin(): void {
    const attempt = this.#activeLogin
    if (attempt === undefined) return
    this.#requestLoginEnd(attempt)
  }

  #requestLoginEnd(attempt: LoginAttempt): void {
    if (attempt.session !== undefined) {
      void attempt.session.cancel().catch(() => {})
      return
    }
    attempt.controller.abort()
  }

  #outcomeFromError(error: unknown): CodexLoginResult {
    if (error instanceof CodexError) {
      if (error.code === "cancelled") return { kind: "cancelled" }
      return { kind: "failed", code: error.code }
    }
    return { kind: "failed", code: "process-failed" }
  }

  async #runLoginStart(attempt: LoginAttempt): Promise<void> {
    this.#activeLogin = attempt
    this.#publish({
      state: "signing-in",
      pendingLogin: null,
      lastLoginError: null,
      notice: null,
    })
    let outcome: CodexLoginResult = { kind: "cancelled" }
    try {
      const session = await this.#gateway.startLogin(attempt.controller.signal)
      if (this.#stopped || attempt.controller.signal.aborted || this.#activeLogin !== attempt) {
        await session.stop()
        outcome = { kind: "cancelled" }
      } else {
        attempt.session = session
        const expiresAt = this.#now() + DEVICE_CODE_TTL_MS
        attempt.timerStop = this.#timers.after(DEVICE_CODE_TTL_MS, () => {
          attempt.timerStop = undefined
          attempt.timedOut = true
          this.#requestLoginEnd(attempt)
        })
        this.#publish({
          state: "signing-in",
          pendingLogin: {
            verificationUrl: session.pending.verificationUrl,
            userCode: session.pending.userCode,
            expiresAt,
          },
          lastLoginError: null,
        })
        attempt.resolveStarted()
        outcome = await session.completion
      }
    } catch (error) {
      outcome = this.#outcomeFromError(error)
    } finally {
      if (attempt.timerStop !== undefined) {
        attempt.timerStop()
        attempt.timerStop = undefined
      }
      this.#activeLogin = undefined
    }
    if (this.#stopped) {
      attempt.resolveStarted()
      return
    }
    this.#applyLoginOutcome(attempt, outcome)
    attempt.resolveStarted()
    await this.#readAfterLogin()
  }

  #applyLoginOutcome(attempt: LoginAttempt, outcome: CodexLoginResult): void {
    let lastLoginError: UsageErrorCode | null = null
    if (outcome.kind === "failed") {
      lastLoginError = usageErrorCodeFromCodex(outcome.code)
    } else if (outcome.kind === "cancelled" && attempt.timedOut) {
      lastLoginError = "login-timed-out"
    }
    this.#publish({
      state: "loading",
      codexAccount: "unknown",
      codexEmail: null,
      chatgptEmail: this.#chatgptEmail,
      pendingLogin: null,
      snapshot: null,
      stale: false,
      lastLoginError,
      lastReadError: null,
      notice: null,
    })
  }

  async #performLogout(): Promise<void> {
    this.#clearAnswerTimer()
    let failure: unknown
    try {
      await this.#gateway.logout()
    } catch (error) {
      failure = error
    }
    let clearFailure: unknown
    try {
      await this.#gateway.clearLocalAuth()
    } catch (error) {
      clearFailure = error
    }
    if (this.#stopped) return
    this.#publish({
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      chatgptEmail: this.#chatgptEmail,
      pendingLogin: null,
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: failure !== undefined || clearFailure !== undefined ? "logout-failed" : null,
    })
  }

  #publish(patch: Partial<UsageStatus>): UsageStatus {
    const previous = this.#status
    const base = previous ?? baseStatus(this.#chatgptEmail)
    const next: UsageStatus = { ...base, ...patch }
    next.accountMismatch = emailsMismatch(next.codexEmail, next.chatgptEmail)
    this.#status = next
    this.#store.publish(next)
    return next
  }

  #readShared(): Promise<void> {
    if (this.#stopped) return Promise.resolve()
    if (this.#activeLogin !== undefined) return Promise.resolve()
    const previous = this.#readPromise
    if (previous !== undefined) {
      if (this.#readEpoch === this.#accountSequence) return previous
      return previous.then(() => this.#readShared())
    }
    const epoch = this.#accountSequence
    let run: Promise<void> = Promise.resolve()
    run = this.#performRead(epoch).finally(() => {
      if (this.#readPromise === run) {
        this.#readPromise = undefined
        this.#readEpoch = undefined
      }
    })
    this.#readPromise = run
    this.#readEpoch = epoch
    return run
  }

  async #readAfterLogin(): Promise<void> {
    if (this.#stopped) return
    const previous = this.#readPromise
    if (previous !== undefined) {
      if (this.#readEpoch === this.#accountSequence) {
        await previous
        return
      }
      await previous
    }
    if (this.#stopped) return
    await this.#readShared()
  }

  async #performRead(epoch: number): Promise<void> {
    this.#clearAnswerTimer()
    this.#lastReadAt = this.#now()
    try {
      const result = await this.#gateway.read()
      if (this.#stopped || epoch !== this.#accountSequence || this.#activeLogin !== undefined)
        return
      this.#applyReadResult(result)
    } catch (error) {
      if (this.#stopped || epoch !== this.#accountSequence || this.#activeLogin !== undefined)
        return
      this.#applyReadError(error)
    }
  }

  #applyReadResult(result: CodexReadResult): void {
    const previous = this.#status
    const lastLoginError = previous?.lastLoginError ?? null
    const account = result.account
    if (account === null) {
      this.#publish({
        state: "signed-out",
        codexAccount: "signed-out",
        codexEmail: null,
        chatgptEmail: this.#chatgptEmail,
        pendingLogin: null,
        snapshot: null,
        stale: false,
        lastLoginError,
        lastReadError: null,
        notice: previous?.notice ?? null,
      })
      return
    }
    const accountChanged = previous !== null && emailsMismatch(previous.codexEmail, account.email)
    const notice = accountChanged ? null : (previous?.notice ?? null)
    const limitsError = result.limitsError ?? null
    if (limitsError !== null) {
      if (limitsError.code === "not-signed-in") {
        this.#publish({
          state: "signed-out",
          codexAccount: "signed-out",
          codexEmail: null,
          chatgptEmail: this.#chatgptEmail,
          pendingLogin: null,
          snapshot: null,
          stale: false,
          lastLoginError,
          lastReadError: null,
          notice,
        })
        return
      }
      this.#applyReadErrorWithAccount(
        account.email,
        accountChanged,
        limitsError,
        lastLoginError,
        notice,
      )
      return
    }
    if (result.limits === null) {
      this.#applyReadErrorWithAccount(
        account.email,
        accountChanged,
        new CodexError("invalid-response", "Codex returned no rate limits"),
        lastLoginError,
        notice,
      )
      return
    }
    this.#publish({
      state: "ready",
      codexAccount: "signed-in",
      codexEmail: account.email,
      chatgptEmail: this.#chatgptEmail,
      pendingLogin: null,
      snapshot: snapshotFromCodex(result.limits, account.planType, this.#now()),
      stale: false,
      lastLoginError,
      lastReadError: null,
      notice,
    })
  }

  #applyReadErrorWithAccount(
    email: string | null,
    accountChanged: boolean,
    error: unknown,
    lastLoginError: UsageErrorCode | null,
    notice: UsageStatus["notice"],
  ): void {
    if (accountChanged) {
      this.#publish({
        state: "error",
        codexAccount: "signed-in",
        codexEmail: email,
        chatgptEmail: this.#chatgptEmail,
        pendingLogin: null,
        snapshot: null,
        stale: false,
        lastLoginError,
        lastReadError: usageErrorCode(error),
        notice,
      })
      return
    }
    const stale = this.#status?.snapshot !== null && this.#status?.snapshot !== undefined
    this.#publish({
      state: "error",
      codexAccount: "signed-in",
      codexEmail: email,
      chatgptEmail: this.#chatgptEmail,
      pendingLogin: null,
      stale,
      lastLoginError,
      lastReadError: usageErrorCode(error),
      notice,
    })
  }

  #applyReadError(error: unknown): void {
    const previous = this.#status
    const lastLoginError = previous?.lastLoginError ?? null
    const stale = previous?.snapshot !== null && previous?.snapshot !== undefined
    const notice = previous?.notice ?? null
    if (error instanceof CodexError) {
      if (error.code === "codex-not-found") {
        this.#publish({
          state: "codex-not-found",
          stale,
          lastLoginError,
          lastReadError: null,
          notice,
        })
        return
      }
      if (error.code === "codex-unsupported") {
        this.#publish({
          state: "codex-unsupported",
          stale,
          lastLoginError,
          lastReadError: null,
          notice,
        })
        return
      }
      if (error.code === "not-signed-in") {
        this.#publish({
          state: "signed-out",
          codexAccount: "signed-out",
          codexEmail: null,
          pendingLogin: null,
          snapshot: null,
          stale: false,
          lastLoginError,
          lastReadError: null,
          notice,
        })
        return
      }
    }
    this.#publish({
      state: "error",
      stale,
      lastLoginError,
      lastReadError: usageErrorCode(error),
      notice,
    })
  }

  #onAnswerEnded(): void {
    if (this.#stopped || this.#activeLogin !== undefined) return
    const now = this.#now()
    const last = this.#lastReadAt
    if (last === null || now - last >= ANSWER_MIN_INTERVAL_MS) {
      if (this.#answerTimerStop === undefined) void this.#readShared()
      return
    }
    if (this.#answerTimerStop !== undefined) return
    this.#answerTimerStop = this.#timers.after(last + ANSWER_MIN_INTERVAL_MS - now, () => {
      this.#answerTimerStop = undefined
      if (this.#stopped) return
      void this.#readShared()
    })
  }

  #clearAnswerTimer(): void {
    this.#answerTimerStop?.()
    this.#answerTimerStop = undefined
  }
}
