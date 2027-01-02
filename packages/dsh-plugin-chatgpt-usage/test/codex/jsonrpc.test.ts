import { PassThrough } from "node:stream"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { CodexError } from "../../src/host/codex/errors"
import { JsonRpcConnection, type JsonRpcProcess } from "../../src/host/codex/jsonrpc"
import type { Timers } from "../../src/host/timers"

interface FakeProcess {
  process: JsonRpcProcess
  sent: string[]
  respond(value: unknown): void
  raw(text: string): void
  exit(): void
  stdin: PassThrough
}

function fakeProcess(): FakeProcess {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const sent: string[] = []
  let buffer = ""
  stdin.on("data", (chunk: Buffer | string) => {
    buffer += String(chunk)
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    sent.push(...lines.filter((line) => line !== ""))
  })
  let finish: (value: { exitCode: number | null; signal: null }) => void = () => {}
  const done = new Promise<{ exitCode: number | null; signal: null }>((resolve) => {
    finish = resolve
  })
  const process: JsonRpcProcess = { stdin, stdout, done }
  return {
    process,
    sent,
    stdin,
    respond(value) {
      stdout.write(`${JSON.stringify(value)}\n`)
    },
    raw(text) {
      stdout.write(text)
    },
    exit() {
      stdout.end()
      finish({ exitCode: 0, signal: null })
    },
  }
}

function manualTimers(): Timers & { fire(): void } {
  let callback: (() => void) | undefined
  return {
    after(_ms, run) {
      callback = run
      return () => {
        callback = undefined
      }
    },
    fire() {
      const run = callback
      callback = undefined
      run?.()
    },
  }
}

const RESULT = z.object({ value: z.string() })

describe("JsonRpcConnection", () => {
  it("sends a request with the JSON-RPC envelope and validates the result", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", { refreshToken: false }, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    expect(JSON.parse(fake.sent[0] ?? "")).toEqual({
      jsonrpc: "2.0",
      id: 1,
      method: "account/read",
      params: { refreshToken: false },
    })
    fake.respond({ jsonrpc: "2.0", id: 1, result: { value: "ok", extra: true } })
    await expect(pending).resolves.toEqual({ value: "ok" })
  })

  it("sends a notification without an id", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    await connection.notify("initialized")
    expect(JSON.parse(fake.sent[0] ?? "")).toEqual({
      jsonrpc: "2.0",
      method: "initialized",
    })
  })

  it("passes notifications to listeners and ignores server requests", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const seen = vi.fn()
    connection.onNotification(seen)
    fake.respond({
      jsonrpc: "2.0",
      method: "account/login/completed",
      params: { loginId: "login-1", success: true },
    })
    fake.respond({
      jsonrpc: "2.0",
      id: 99,
      method: "item/commandExecutionRequestApproval",
      params: {},
    })
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1))
    expect(seen).toHaveBeenCalledWith("account/login/completed", {
      loginId: "login-1",
      success: true,
    })
  })

  it("rejects a malformed line without exposing it", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", {}, RESULT)
    fake.raw("not-json secret-value\n")
    await expect(pending).rejects.toMatchObject({ code: "protocol-error" })
    await expect(pending).rejects.not.toThrow(/secret-value/u)
  })

  it("rejects a line over the size limit", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, {
      timers: manualTimers(),
      maxLineChars: 20,
    })
    const pending = connection.request("account/read", {}, RESULT)
    fake.raw(`${"x".repeat(21)}\n`)
    await expect(pending).rejects.toMatchObject({ code: "protocol-error" })
  })

  it("rejects pending requests when the process exits", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", {}, RESULT)
    fake.exit()
    await expect(pending).rejects.toMatchObject({ code: "process-exited" })
  })

  it("times out a request and rejects its pending response later", async () => {
    const fake = fakeProcess()
    const timers = manualTimers()
    const connection = new JsonRpcConnection(fake.process, { timers })
    const pending = connection.request("account/rateLimits/read", {}, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    timers.fire()
    await expect(pending).rejects.toMatchObject({ code: "timeout" })
  })

  it("maps method-not-found to codex-unsupported", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", {}, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    fake.respond({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32601, message: "Method not found" },
    })
    await expect(pending).rejects.toMatchObject({ code: "codex-unsupported" })
  })

  it("maps the signed-out limits error to not-signed-in", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/rateLimits/read", {}, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    fake.respond({
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32600, message: "codex account authentication required to read rate limits" },
    })
    await expect(pending).rejects.toMatchObject({ code: "not-signed-in" })
  })

  it("rejects a result that does not match the schema", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", {}, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    fake.respond({ jsonrpc: "2.0", id: 1, result: { value: 1 } })
    await expect(pending).rejects.toMatchObject({ code: "invalid-response" })
  })

  it("rejects a response with no result or error", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    const pending = connection.request("account/read", {}, RESULT)
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    fake.respond({ jsonrpc: "2.0", id: 1 })
    await expect(pending).rejects.toMatchObject({ code: "protocol-error" })
  })

  it("rejects a write to a closed process", async () => {
    const fake = fakeProcess()
    const connection = new JsonRpcConnection(fake.process, { timers: manualTimers() })
    fake.stdin.destroy()
    await expect(connection.notify("initialized")).rejects.toBeInstanceOf(CodexError)
  })
})
