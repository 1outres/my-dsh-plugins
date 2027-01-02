import { rm } from "node:fs/promises"
import { join } from "node:path"
import { DEVICE_CODE_TTL_MS } from "../../shared/contract"
import type { Timers } from "../timers"
import { type CodexAccountInfo, CodexAppServer, type CodexRateLimits } from "./app-server"
import { codexChildEnvironment } from "./environment"
import { CodexError, type CodexErrorCode } from "./errors"
import { ensureCodexHome } from "./home"
import { JsonRpcConnection } from "./jsonrpc"
import { PROCESS_GRACE_MS, resolveCodexExecutable, stopCodexProcess } from "./process"
import type { CodexProcessHandle, CodexProcessRuntime } from "./runtime"

export { DEVICE_CODE_TTL_MS }

export interface CodexReadResult {
  readonly account: CodexAccountInfo | null
  readonly limits: CodexRateLimits | null
  readonly limitsError?: CodexError | null
}

export type CodexLoginResult =
  | { readonly kind: "success" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly code: CodexErrorCode }

export interface CodexLoginSession {
  readonly pending: { readonly verificationUrl: string; readonly userCode: string }
  readonly completion: Promise<CodexLoginResult>
  cancel(): Promise<CodexLoginResult>
  stop(): Promise<CodexLoginResult>
}

export interface CodexGatewayOptions {
  readonly runtime: CodexProcessRuntime
  readonly command: string
  readonly codexHome: string
  readonly timers: Timers
  readonly processEnv: NodeJS.ProcessEnv
  readonly requestTimeoutMs?: number
  readonly graceMs?: number
}

class SerialQueue {
  #tail: Promise<void> = Promise.resolve()
  #disposed = false

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (this.#disposed) throw new CodexError("process-failed", "The Codex gateway is stopped")
    if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
    let release: () => void = () => {}
    const next = new Promise<void>((resolve) => {
      release = resolve
    })
    const previous = this.#tail
    this.#tail = previous.then(() => next)
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) return
        settled = true
        release()
        reject(new CodexError("cancelled", "The Codex login was cancelled"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      previous.then(() => {
        if (settled) return
        settled = true
        signal?.removeEventListener("abort", onAbort)
        resolve()
      })
    })
    if (this.#disposed) {
      release()
      throw new CodexError("process-failed", "The Codex gateway is stopped")
    }
    let released = false
    return () => {
      if (released) return
      released = true
      release()
    }
  }

  stop(): void {
    this.#disposed = true
  }

  async drain(): Promise<void> {
    await this.#tail
  }
}

function classifyLoginFailure(error: string | null): "login-timed-out" | "login-failed" {
  if (error !== null && /timed out|expired/iu.test(error)) return "login-timed-out"
  return "login-failed"
}

export class CodexGateway {
  readonly #runtime: CodexProcessRuntime
  readonly #command: string
  readonly #codexHome: string
  readonly #timers: Timers
  readonly #processEnv: NodeJS.ProcessEnv
  readonly #requestTimeoutMs: number | undefined
  readonly #graceMs: number
  readonly #queue = new SerialQueue()
  #disposed = false
  #disposePromise: Promise<void> | undefined
  #activeProcessStop: (() => Promise<void>) | undefined
  #loginSession: CodexLoginSession | undefined

  constructor(options: CodexGatewayOptions) {
    this.#runtime = options.runtime
    this.#command = options.command
    this.#codexHome = options.codexHome
    this.#timers = options.timers
    this.#processEnv = options.processEnv
    this.#requestTimeoutMs = options.requestTimeoutMs
    this.#graceMs = options.graceMs ?? PROCESS_GRACE_MS
  }

  read(): Promise<CodexReadResult> {
    return this.#withProcess(async (server) => {
      const account = await server.readAccount()
      if (account === null) return { account: null, limits: null }
      try {
        const limits = await server.readRateLimits()
        return { account, limits }
      } catch (error) {
        if (error instanceof CodexError) return { account, limits: null, limitsError: error }
        throw error
      }
    })
  }

  readRateLimits(): Promise<CodexRateLimits> {
    return this.#withProcess((server) => server.readRateLimits())
  }

  logout(): Promise<void> {
    return this.#withProcess(async (server) => {
      await server.logout()
    })
  }

  async clearLocalAuth(): Promise<void> {
    try {
      await rm(join(this.#codexHome, "auth.json"), { force: true })
    } catch (error) {
      throw new CodexError("setup-failed", "The local Codex login could not be removed", {
        cause: error,
      })
    }
  }

  async startLogin(signal?: AbortSignal): Promise<CodexLoginSession> {
    this.#assertOpen()
    if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
    const release = await this.#queue.acquire(signal)
    let handle: CodexProcessHandle | undefined
    let handedOff = false
    const stopActive = async (): Promise<void> => {
      if (handle !== undefined) await stopCodexProcess(handle, this.#timers, this.#graceMs)
    }
    const onAbort = (): void => {
      void stopActive()
    }
    signal?.addEventListener("abort", onAbort, { once: true })
    try {
      if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
      handle = await this.#spawnProcess()
      this.#activeProcessStop = stopActive
      if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
      const connection = new JsonRpcConnection(handle, {
        timers: this.#timers,
        ...(this.#requestTimeoutMs === undefined
          ? {}
          : { requestTimeoutMs: this.#requestTimeoutMs }),
      })
      const server = new CodexAppServer(connection)
      await server.initialize()
      if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
      const login = await server.startDeviceLogin()
      if (signal?.aborted) throw new CodexError("cancelled", "The Codex login was cancelled")
      let resolveOutcome: (outcome: CodexLoginResult) => void = () => {}
      const completion = new Promise<CodexLoginResult>((resolve) => {
        resolveOutcome = resolve
      })
      let cleanup: Promise<CodexLoginResult> | undefined
      const finish = (outcome: CodexLoginResult): Promise<CodexLoginResult> => {
        if (cleanup !== undefined) return cleanup
        cleanup = (async () => {
          await stopCodexProcess(handle as CodexProcessHandle, this.#timers, this.#graceMs)
          if (this.#loginSession === session) this.#loginSession = undefined
          release()
          resolveOutcome(outcome)
          return outcome
        })()
        return cleanup
      }
      const session: CodexLoginSession = {
        pending: { verificationUrl: login.verificationUrl, userCode: login.userCode },
        completion,
        cancel: async () => {
          await Promise.resolve()
          if (cleanup !== undefined) return cleanup
          void server.cancelLogin(login.loginId).catch(() => {})
          return finish({ kind: "cancelled" })
        },
        stop: async () => {
          await Promise.resolve()
          return finish({ kind: "cancelled" })
        },
      }
      this.#loginSession = session
      this.#activeProcessStop = undefined
      handedOff = true
      server.waitForLoginCompleted(login.loginId).then(
        (result) => {
          if (result.success) void finish({ kind: "success" })
          else void finish({ kind: "failed", code: classifyLoginFailure(result.error) })
        },
        (error: unknown) => {
          const code =
            error instanceof CodexError &&
            (error.code === "protocol-error" || error.code === "process-exited")
              ? error.code
              : "login-failed"
          void finish({ kind: "failed", code })
        },
      )
      return session
    } catch (error) {
      if (signal?.aborted || (error instanceof CodexError && error.code === "cancelled")) {
        throw new CodexError("cancelled", "The Codex login was cancelled", { cause: error })
      }
      throw error
    } finally {
      signal?.removeEventListener("abort", onAbort)
      if (!handedOff) {
        if (handle !== undefined) {
          await stopCodexProcess(handle, this.#timers, this.#graceMs)
        }
        this.#activeProcessStop = undefined
        release()
      }
    }
  }

  dispose(): Promise<void> {
    if (this.#disposePromise !== undefined) return this.#disposePromise
    this.#disposed = true
    this.#queue.stop()
    this.#disposePromise = (async () => {
      const login = this.#loginSession
      if (login !== undefined) await login.stop()
      const stop = this.#activeProcessStop
      if (stop !== undefined) await stop()
      await this.#queue.drain()
    })()
    return this.#disposePromise
  }

  #assertOpen(): void {
    if (this.#disposed) throw new CodexError("process-failed", "The Codex gateway is stopped")
  }

  async #withProcess<T>(work: (server: CodexAppServer) => Promise<T>): Promise<T> {
    this.#assertOpen()
    const release = await this.#queue.acquire()
    let handle: CodexProcessHandle | undefined
    try {
      handle = await this.#spawnProcess()
      const stop = (): Promise<void> =>
        stopCodexProcess(handle as CodexProcessHandle, this.#timers, this.#graceMs)
      this.#activeProcessStop = stop
      const connection = new JsonRpcConnection(handle, {
        timers: this.#timers,
        ...(this.#requestTimeoutMs === undefined
          ? {}
          : { requestTimeoutMs: this.#requestTimeoutMs }),
      })
      const server = new CodexAppServer(connection)
      await server.initialize()
      return await work(server)
    } finally {
      if (handle !== undefined) {
        await stopCodexProcess(handle, this.#timers, this.#graceMs)
      }
      this.#activeProcessStop = undefined
      release()
    }
  }

  async #spawnProcess(): Promise<CodexProcessHandle> {
    const executable = await resolveCodexExecutable(this.#runtime, this.#command)
    try {
      await ensureCodexHome(this.#codexHome)
    } catch (error) {
      throw new CodexError("setup-failed", "The Codex home could not be prepared", { cause: error })
    }
    const env = codexChildEnvironment(this.#codexHome, this.#processEnv)
    try {
      return this.#runtime.spawn({
        argv: [executable, "app-server"],
        cwd: this.#codexHome,
        env,
      })
    } catch (error) {
      throw new CodexError("process-failed", "The Codex process could not start", { cause: error })
    }
  }
}
