import { PassThrough } from "node:stream"
import { describe, expect, it } from "vitest"
import { resolveCodexExecutable, stopCodexProcess } from "../../src/host/codex/process"
import type { CodexProcessHandle, CodexProcessRuntime } from "../../src/host/codex/runtime"
import type { Timers } from "../../src/host/timers"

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

function fakeHandle(exitOnStdinEnd: boolean) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  let finish: () => void = () => {}
  const done = new Promise<{ exitCode: number | null; signal: null }>((resolve) => {
    finish = () => resolve({ exitCode: 0, signal: null })
  })
  let terminated = 0
  const handle: CodexProcessHandle = {
    stdin,
    stdout,
    done,
    terminate() {
      terminated += 1
      finish()
    },
  }
  stdin.on("finish", () => {
    if (exitOnStdinEnd) finish()
  })
  return {
    handle,
    terminated: () => terminated,
  }
}

describe("stopCodexProcess", () => {
  it("closes stdin and waits for a clean exit", async () => {
    const fake = fakeHandle(true)
    await stopCodexProcess(fake.handle, manualTimers())
    expect(fake.terminated()).toBe(0)
  })

  it("terminates only after the grace time", async () => {
    const timers = manualTimers()
    const fake = fakeHandle(false)
    let stopped = false
    const stopping = stopCodexProcess(fake.handle, timers).then(() => {
      stopped = true
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.terminated()).toBe(0)
    expect(stopped).toBe(false)
    timers.fire()
    await stopping
    expect(fake.terminated()).toBe(1)
    expect(stopped).toBe(true)
  })

  it("stops once when called twice", async () => {
    const timers = manualTimers()
    const fake = fakeHandle(false)
    const first = stopCodexProcess(fake.handle, timers)
    const second = stopCodexProcess(fake.handle, timers)
    timers.fire()
    await Promise.all([first, second])
    expect(fake.terminated()).toBe(1)
  })
})

describe("resolveCodexExecutable", () => {
  it("maps a missing executable to codex-not-found", async () => {
    const runtime: CodexProcessRuntime = {
      resolveExecutable: async () => {
        const error = new Error("missing")
        error.name = "SubprocessExecutableNotFoundError"
        throw error
      },
      spawn: () => {
        throw new Error("unused")
      },
    }
    await expect(resolveCodexExecutable(runtime, "codex")).rejects.toMatchObject({
      code: "codex-not-found",
    })
  })

  it("returns the resolved path", async () => {
    const runtime: CodexProcessRuntime = {
      resolveExecutable: async () => "/usr/bin/codex",
      spawn: () => {
        throw new Error("unused")
      },
    }
    await expect(resolveCodexExecutable(runtime, "codex")).resolves.toBe("/usr/bin/codex")
  })
})
