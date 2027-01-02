import type { Readable, Writable } from "node:stream"
import { z } from "zod"
import type { Timers } from "../timers"
import { CodexError } from "./errors"

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
export const MAX_LINE_CHARS = 1_000_000

export interface JsonRpcProcess {
  readonly stdin: Writable | undefined
  readonly stdout: Readable | undefined
  readonly done: Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>
}

export interface JsonRpcOptions {
  readonly timers: Timers
  readonly requestTimeoutMs?: number
  readonly maxLineChars?: number
}

interface PendingRequest {
  readonly method: string
  readonly schema: z.ZodType<unknown>
  readonly resolve: (value: unknown) => void
  readonly reject: (error: unknown) => void
  readonly stopTimer: () => void
}

const errorSchema = z.object({
  code: z.number(),
  message: z.string(),
})

const responseSchema = z.object({
  id: z.union([z.string(), z.number()]),
  result: z.unknown().optional(),
  error: errorSchema.optional(),
})

const notificationSchema = z.object({
  method: z.string(),
  params: z.unknown().optional(),
})

function failureFor(method: string, code: number, message: string): CodexError {
  if (code === -32601 || /method not found|unknown method/iu.test(message)) {
    return new CodexError("codex-unsupported", `Codex does not support ${method}`)
  }
  if (/authentication required/iu.test(message)) {
    return new CodexError("not-signed-in", "Codex is not signed in")
  }
  if (method === "account/login/start" || method === "account/login/cancel") {
    return new CodexError("login-failed", "Codex login request failed")
  }
  if (method === "account/logout") {
    return new CodexError("logout-failed", "Codex logout request failed")
  }
  return new CodexError("read-failed", `Codex request failed: ${method}`)
}

export class JsonRpcConnection {
  readonly #process: JsonRpcProcess
  readonly #timers: Timers
  readonly #requestTimeoutMs: number
  readonly #maxLineChars: number
  readonly #pending = new Map<number, PendingRequest>()
  readonly #notificationListeners = new Set<(method: string, params: unknown) => void>()
  readonly #closeListeners = new Set<() => void>()
  #nextId = 1
  #partialLine = ""
  #failure: CodexError | undefined

  constructor(process: JsonRpcProcess, options: JsonRpcOptions) {
    this.#process = process
    this.#timers = options.timers
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.#maxLineChars = options.maxLineChars ?? MAX_LINE_CHARS
    process.stdout?.setEncoding("utf8")
    process.stdout?.on("data", (chunk: string | Buffer) => this.#onOutput(String(chunk)))
    process.stdout?.on("error", () =>
      this.#fail(new CodexError("process-exited", "Codex output failed")),
    )
    process.stdin?.on("error", () => {})
    process.done.then(
      () => this.#processEnded(),
      () => this.#processEnded(),
    )
  }

  get closed(): boolean {
    return this.#failure !== undefined
  }

  onNotification(listener: (method: string, params: unknown) => void): () => void {
    this.#notificationListeners.add(listener)
    return () => {
      this.#notificationListeners.delete(listener)
    }
  }

  onClose(listener: () => void): () => void {
    if (this.#failure !== undefined) {
      listener()
      return () => {}
    }
    this.#closeListeners.add(listener)
    return () => {
      this.#closeListeners.delete(listener)
    }
  }

  async notify(method: string, params?: unknown): Promise<void> {
    this.#throwIfClosed()
    const message =
      params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params }
    await this.#write(`${JSON.stringify(message)}\n`)
  }

  request<T>(method: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
    this.#throwIfClosed()
    const id = this.#nextId
    this.#nextId += 1
    const message = { jsonrpc: "2.0", id, method, params }
    return new Promise<T>((resolve, reject) => {
      const stopTimer = this.#timers.after(this.#requestTimeoutMs, () => {
        const pending = this.#pending.get(id)
        if (pending === undefined) return
        this.#pending.delete(id)
        pending.reject(new CodexError("timeout", `Codex request timed out: ${method}`))
      })
      this.#pending.set(id, {
        method,
        schema,
        resolve: (value) => resolve(value as T),
        reject,
        stopTimer,
      })
      this.#write(`${JSON.stringify(message)}\n`).catch((error: unknown) => {
        const pending = this.#pending.get(id)
        if (pending === undefined) return
        this.#pending.delete(id)
        pending.stopTimer()
        pending.reject(error)
        this.#fail(
          error instanceof CodexError
            ? error
            : new CodexError("process-exited", "Codex input failed"),
        )
      })
    })
  }

  #throwIfClosed(): void {
    if (this.#failure !== undefined) throw this.#failure
  }

  #write(line: string): Promise<void> {
    const stdin = this.#process.stdin
    if (stdin === undefined || stdin.destroyed) {
      return Promise.reject(new CodexError("process-exited", "Codex input is closed"))
    }
    return new Promise((resolve, reject) => {
      try {
        stdin.write(line, (error?: Error | null) => {
          if (error !== undefined && error !== null) {
            reject(new CodexError("process-exited", "Codex input failed"))
            return
          }
          resolve()
        })
      } catch {
        reject(new CodexError("process-exited", "Codex input failed"))
      }
    })
  }

  #onOutput(chunk: string): void {
    if (this.#failure !== undefined) return
    const lines = `${this.#partialLine}${chunk}`.split("\n")
    this.#partialLine = lines.pop() ?? ""
    if (this.#partialLine.length > this.#maxLineChars) {
      this.#fail(new CodexError("protocol-error", "Codex output line is too long"))
      return
    }
    for (const line of lines) {
      if (line.length > this.#maxLineChars) {
        this.#fail(new CodexError("protocol-error", "Codex output line is too long"))
        return
      }
      this.#onLine(line)
      if (this.#failure !== undefined) return
    }
  }

  #processEnded(): void {
    if (this.#failure !== undefined) return
    if (this.#partialLine !== "") {
      const line = this.#partialLine
      this.#partialLine = ""
      this.#onLine(line)
    }
    this.#fail(new CodexError("process-exited", "Codex process exited"))
  }

  #onLine(line: string): void {
    if (line.trim() === "") return
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      this.#fail(new CodexError("protocol-error", "Codex sent invalid JSON"))
      return
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      this.#fail(new CodexError("protocol-error", "Codex sent an invalid message"))
      return
    }
    const object = parsed as Record<string, unknown>
    if (typeof object.method === "string") {
      const notification = notificationSchema.safeParse(object)
      if (!notification.success) {
        this.#fail(new CodexError("protocol-error", "Codex sent an invalid notification"))
        return
      }
      if ("id" in object) return
      for (const listener of [...this.#notificationListeners]) {
        listener(notification.data.method, notification.data.params)
      }
      return
    }
    const response = responseSchema.safeParse(object)
    if (
      !response.success ||
      (response.data.result === undefined && response.data.error === undefined)
    ) {
      this.#fail(new CodexError("protocol-error", "Codex sent an invalid response"))
      return
    }
    const pending = this.#pending.get(response.data.id as number)
    if (pending === undefined) {
      this.#fail(new CodexError("protocol-error", "Codex sent a response for an unknown request"))
      return
    }
    this.#pending.delete(response.data.id as number)
    pending.stopTimer()
    if (response.data.error !== undefined) {
      pending.reject(
        failureFor(pending.method, response.data.error.code, response.data.error.message),
      )
      return
    }
    const parsedResult = pending.schema.safeParse(response.data.result)
    if (!parsedResult.success) {
      pending.reject(
        new CodexError("invalid-response", `Invalid Codex response for ${pending.method}`),
      )
      return
    }
    pending.resolve(parsedResult.data)
  }

  #fail(error: CodexError): void {
    if (this.#failure !== undefined) return
    this.#failure = error
    const pending = [...this.#pending.values()]
    this.#pending.clear()
    for (const entry of pending) {
      entry.stopTimer()
      entry.reject(error)
    }
    for (const listener of [...this.#closeListeners]) listener()
    this.#closeListeners.clear()
  }
}
