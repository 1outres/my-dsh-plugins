import type { SignInAccount, SubscriptionStatus } from "../contract"
import { POLL_INTERVAL_MS } from "./config"
import type { RemoteResult, SubscriptionRemote } from "./types"

export interface SubscriptionSettingsSnapshot {
  readonly status: SubscriptionStatus | null
  readonly loading: boolean
  readonly error: string | null
  readonly callbackUrl: string
  readonly confirmingSignOut: boolean
  readonly busy: boolean
  readonly refreshing: boolean
}

export interface SubscriptionSettingsControllerOptions {
  readonly remote: SubscriptionRemote
  readonly pollIntervalMs?: number
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function attemptOpen(status: SubscriptionStatus): boolean {
  return status.state === "signing-in" && (status.pending !== null || status.completing)
}

export class SubscriptionSettingsController {
  private readonly remote: SubscriptionRemote
  private readonly pollIntervalMs: number
  private readonly listeners = new Set<() => void>()
  private current: SubscriptionSettingsSnapshot = {
    status: null,
    loading: true,
    error: null,
    callbackUrl: "",
    confirmingSignOut: false,
    busy: false,
    refreshing: false,
  }
  private timer: ReturnType<typeof setInterval> | undefined
  private disposed = false
  private refreshingStatus = false
  private actionSequence = 0

  constructor(options: SubscriptionSettingsControllerOptions) {
    this.remote = options.remote
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS
  }

  getSnapshot(): SubscriptionSettingsSnapshot {
    return this.current
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async start(): Promise<void> {
    await this.refresh()
  }

  async refresh(): Promise<void> {
    if (this.disposed || this.refreshingStatus) return
    this.refreshingStatus = true
    const actionAtStart = this.actionSequence
    try {
      const result = await this.remote.status()
      if (this.disposed || this.actionSequence !== actionAtStart) return
      this.applyResult(result)
    } catch (error) {
      if (this.disposed || this.actionSequence !== actionAtStart) return
      this.update({ loading: false, error: messageOf(error) })
    } finally {
      this.refreshingStatus = false
    }
  }

  setCallbackUrl(value: string): void {
    if (this.disposed || this.current.callbackUrl === value) return
    this.update({ callbackUrl: value })
  }

  requestSignOut(): void {
    if (this.disposed || this.current.status?.state !== "signed-in") return
    this.update({ confirmingSignOut: true })
  }

  cancelSignOut(): void {
    if (this.disposed || !this.current.confirmingSignOut) return
    this.update({ confirmingSignOut: false })
  }

  submitCallback(): Promise<boolean> {
    if (this.current.busy) return Promise.resolve(false)
    const value = this.current.callbackUrl.trim()
    if (value.length === 0) return Promise.resolve(false)
    return this.completeSignIn(value)
  }

  startSignIn(account: SignInAccount): Promise<boolean> {
    return this.action(() => this.remote.startSignIn(account), true)
  }

  completeSignIn(callbackUrl: string): Promise<boolean> {
    return this.action(() => this.remote.completeSignIn(callbackUrl), false)
  }

  cancelSignIn(): Promise<boolean> {
    return this.action(() => this.remote.cancelSignIn(), true)
  }

  signOut(): Promise<boolean> {
    return this.action(() => this.remote.signOut(), true)
  }

  async refreshModels(): Promise<boolean> {
    if (this.disposed) return false
    this.update({ refreshing: true })
    try {
      return await this.action(() => this.remote.refreshModels(), false)
    } finally {
      if (!this.disposed) this.update({ refreshing: false })
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopPolling()
    this.listeners.clear()
  }

  private async action(
    run: () => Promise<RemoteResult<SubscriptionStatus>>,
    clearDraft: boolean,
  ): Promise<boolean> {
    if (this.disposed) return false
    const actionId = ++this.actionSequence
    this.update({ busy: true })
    try {
      const result = await run()
      if (this.disposed || actionId !== this.actionSequence) return false
      if (!result.ok) {
        this.update({ loading: false, error: result.error.message, busy: false })
        this.actionSequence += 1
        return false
      }
      const status = result.value
      this.update({
        status,
        loading: false,
        error: null,
        busy: false,
        callbackUrl: clearDraft ? "" : this.keptCallbackUrl(status),
        confirmingSignOut: status.state === "signed-in" ? this.current.confirmingSignOut : false,
      })
      this.actionSequence += 1
      return true
    } catch (error) {
      if (this.disposed || actionId !== this.actionSequence) return false
      this.update({ loading: false, error: messageOf(error), busy: false })
      this.actionSequence += 1
      return false
    }
  }

  private applyResult(result: RemoteResult<SubscriptionStatus>): void {
    if (!result.ok) {
      this.update({ loading: false, error: result.error.message })
      return
    }
    const status = result.value
    this.update({
      status,
      loading: false,
      error: null,
      callbackUrl: this.keptCallbackUrl(status),
      confirmingSignOut: status.state === "signed-in" ? this.current.confirmingSignOut : false,
    })
  }

  private keptCallbackUrl(status: SubscriptionStatus): string {
    if (this.current.callbackUrl === "") return ""
    return attemptOpen(status) ? this.current.callbackUrl : ""
  }

  private update(patch: Partial<SubscriptionSettingsSnapshot>): void {
    this.current = { ...this.current, ...patch }
    this.syncPolling()
    for (const listener of [...this.listeners]) listener()
  }

  private syncPolling(): void {
    const signingIn = this.current.status?.state === "signing-in"
    if (signingIn && this.timer === undefined) {
      this.timer = setInterval(() => {
        void this.refresh()
      }, this.pollIntervalMs)
    } else if (!signingIn && this.timer !== undefined) {
      this.stopPolling()
    }
  }

  private stopPolling(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer)
      this.timer = undefined
    }
  }
}
