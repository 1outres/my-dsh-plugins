import { PassThrough } from "node:stream"
import type { CodexRateLimits } from "../../src/host/codex/app-server"
import type {
  CodexProcessHandle,
  CodexProcessRuntime,
  CodexSpawnSpec,
} from "../../src/host/codex/runtime"

export interface FakeAccount {
  email: string | null
  planType: string | null
}

export interface RpcFailure {
  code: number
  message: string
}

export interface FakeCodexOptions {
  account?: FakeAccount | null
  rateLimits?: CodexRateLimits
  missingExecutable?: boolean
  executablePath?: string
  exitOnStdinEnd?: boolean
  accountFailure?: RpcFailure | null
  rateLimitsFailure?: RpcFailure | null
  loginStartFailure?: RpcFailure | null
  logoutFailure?: RpcFailure | null
  cancelFailure?: RpcFailure | null
  holdMethods?: readonly string[]
}

export interface FakeProcessRecord {
  readonly spec: CodexSpawnSpec
  readonly stdin: PassThrough
  readonly stdout: PassThrough
  readonly done: Promise<{ exitCode: number | null; signal: null }>
  readonly requests: { method: string; params: unknown }[]
  readonly notifications: { method: string; params: unknown }[]
  loginId: string | undefined
  stdinEnded: boolean
  terminated: boolean
  live: boolean
}

export const DEFAULT_RATE_LIMITS: CodexRateLimits = {
  primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1800000000 },
  secondary: null,
  credits: { hasCredits: true, unlimited: false, balance: "1000.0000000000" },
  planType: "pro",
}

export class FakeCodexRuntime implements CodexProcessRuntime {
  account: FakeAccount | null
  rateLimits: CodexRateLimits
  missingExecutable: boolean
  executablePath: string
  exitOnStdinEnd: boolean
  accountFailure: RpcFailure | null
  rateLimitsFailure: RpcFailure | null
  loginStartFailure: RpcFailure | null
  logoutFailure: RpcFailure | null
  cancelFailure: RpcFailure | null
  readonly holdMethods = new Set<string>()
  readonly processes: FakeProcessRecord[] = []
  readonly held: (() => void)[] = []
  readonly specs: CodexSpawnSpec[] = []
  readonly #spawnListeners = new Set<() => void>()
  readonly #heldListeners = new Set<() => void>()
  #loginCounter = 0

  constructor(options: FakeCodexOptions = {}) {
    this.account = options.account === undefined ? null : options.account
    this.rateLimits = options.rateLimits ?? DEFAULT_RATE_LIMITS
    this.missingExecutable = options.missingExecutable ?? false
    this.executablePath = options.executablePath ?? "/usr/bin/codex"
    this.exitOnStdinEnd = options.exitOnStdinEnd ?? true
    this.accountFailure = options.accountFailure ?? null
    this.rateLimitsFailure = options.rateLimitsFailure ?? null
    this.loginStartFailure = options.loginStartFailure ?? null
    this.logoutFailure = options.logoutFailure ?? null
    this.cancelFailure = options.cancelFailure ?? null
    for (const method of options.holdMethods ?? []) this.holdMethods.add(method)
  }

  resolveExecutable(command: string): Promise<string> {
    if (this.missingExecutable) {
      const error = new Error("Codex CLI was not found")
      error.name = "SubprocessExecutableNotFoundError"
      return Promise.reject(error)
    }
    return Promise.resolve(command === "codex" ? this.executablePath : command)
  }

  spawn(spec: CodexSpawnSpec): CodexProcessHandle {
    this.specs.push(spec)
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let resolveDone: (value: { exitCode: number | null; signal: null }) => void = () => {}
    const done = new Promise<{ exitCode: number | null; signal: null }>((resolve) => {
      resolveDone = resolve
    })
    const record: FakeProcessRecord = {
      spec,
      stdin,
      stdout,
      done,
      requests: [],
      notifications: [],
      loginId: undefined,
      stdinEnded: false,
      terminated: false,
      live: true,
    }
    this.processes.push(record)
    for (const listener of [...this.#spawnListeners]) listener()
    const finish = (): void => {
      if (!record.live) return
      record.live = false
      stdout.end()
      resolveDone({ exitCode: 0, signal: null })
    }
    const write = (message: unknown): void => {
      if (!record.live) return
      stdout.write(`${JSON.stringify(message)}\n`)
    }
    const respond = (method: string, id: unknown, _params: unknown): void => {
      const error = (failure: RpcFailure): void => {
        write({ jsonrpc: "2.0", id, error: failure })
      }
      if (method === "initialize") {
        write({
          jsonrpc: "2.0",
          id,
          result: {
            userAgent: "codex-cli/0.180.0",
            codexHome: spec.cwd,
            platformFamily: "unix",
            platformOs: "linux",
          },
        })
        return
      }
      if (method === "account/read") {
        if (this.accountFailure !== null) {
          error(this.accountFailure)
          return
        }
        if (this.account === null) {
          write({
            jsonrpc: "2.0",
            id,
            result: { account: null, userId: null, requiresOpenaiAuth: true },
          })
          return
        }
        write({
          jsonrpc: "2.0",
          id,
          result: {
            account: {
              type: "chatgpt",
              email: this.account.email,
              planType: this.account.planType ?? "pro",
              workspaceName: null,
            },
            userId: "user-1",
            requiresOpenaiAuth: false,
          },
        })
        return
      }
      if (method === "account/rateLimits/read") {
        if (this.rateLimitsFailure !== null) {
          error(this.rateLimitsFailure)
          return
        }
        if (this.account === null) {
          error({
            code: -32600,
            message: "codex account authentication required to read rate limits",
          })
          return
        }
        write({ jsonrpc: "2.0", id, result: { rateLimits: this.rateLimits } })
        return
      }
      if (method === "account/login/start") {
        if (this.loginStartFailure !== null) {
          error(this.loginStartFailure)
          return
        }
        this.#loginCounter += 1
        const loginId = `login-${this.#loginCounter}`
        record.loginId = loginId
        write({
          jsonrpc: "2.0",
          id,
          result: {
            type: "chatgptDeviceCode",
            loginId,
            verificationUrl: "https://auth.openai.com/codex/device",
            userCode: "ABCD-1234",
          },
        })
        return
      }
      if (method === "account/login/cancel") {
        if (this.cancelFailure !== null) {
          error(this.cancelFailure)
          return
        }
        write({ jsonrpc: "2.0", id, result: { status: "canceled" } })
        return
      }
      if (method === "account/logout") {
        if (this.logoutFailure !== null) {
          error(this.logoutFailure)
          return
        }
        this.account = null
        write({ jsonrpc: "2.0", id, result: {} })
        return
      }
      error({ code: -32601, message: `unknown method ${method}` })
    }
    let buffer = ""
    stdin.on("data", (chunk: Buffer | string) => {
      buffer += String(chunk)
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        if (line === "") continue
        const message = JSON.parse(line) as {
          id?: unknown
          method?: string
          params?: unknown
        }
        if (typeof message.method !== "string") continue
        if (message.id === undefined) {
          record.notifications.push({ method: message.method, params: message.params })
          continue
        }
        record.requests.push({ method: message.method, params: message.params })
        const run = (): void => respond(message.method ?? "", message.id, message.params)
        if (this.holdMethods.has(message.method)) {
          this.held.push(run)
          for (const listener of [...this.#heldListeners]) listener()
        } else {
          run()
        }
      }
    })
    stdin.on("finish", () => {
      record.stdinEnded = true
      if (this.exitOnStdinEnd) finish()
    })
    return {
      stdin,
      stdout,
      done,
      terminate: () => {
        record.terminated = true
        finish()
      },
    }
  }

  completeLogin(success = true, error: string | null = null): void {
    for (const record of this.processes) {
      if (record.loginId === undefined || !record.live) continue
      record.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "account/login/completed",
          params: { loginId: record.loginId, success, error, onboardingEntrypoint: null },
        })}\n`,
      )
    }
  }

  releaseHeld(): void {
    for (const run of this.held.splice(0)) run()
  }

  waitForSpawn(count: number): Promise<void> {
    if (this.processes.length >= count) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const check = (): void => {
        if (this.processes.length < count) return
        this.#spawnListeners.delete(check)
        resolve()
      }
      this.#spawnListeners.add(check)
    })
  }

  waitForHeld(count: number): Promise<void> {
    if (this.held.length >= count) return Promise.resolve()
    return new Promise<void>((resolve) => {
      const check = (): void => {
        if (this.held.length < count) return
        this.#heldListeners.delete(check)
        resolve()
      }
      this.#heldListeners.add(check)
    })
  }

  lastProcess(): FakeProcessRecord | undefined {
    return this.processes.at(-1)
  }

  process(index: number): FakeProcessRecord | undefined {
    return this.processes[index]
  }
}
