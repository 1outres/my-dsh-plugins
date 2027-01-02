import { describe, expect, it, vi } from "vitest"
import { CodexError, type CodexErrorCode } from "../../src/host/codex/errors"
import type {
  CodexLoginResult,
  CodexLoginSession,
  CodexReadResult,
} from "../../src/host/codex/gateway"
import { systemTimers } from "../../src/host/timers"
import { type UsageCodexGateway, UsageEngine } from "../../src/host/usage/engine"

const SIGNED_OUT: CodexReadResult = { account: null, limits: null }

function account() {
  return {
    currentEmail: async () => null,
    subscribe: () => () => {},
    onAnswerEnded: () => () => {},
  }
}

function gatewayWithStartError(code: CodexErrorCode): UsageCodexGateway {
  return {
    read: async () => SIGNED_OUT,
    startLogin: async () => {
      throw new CodexError(code, "login failed")
    },
    logout: async () => {},
    clearLocalAuth: async () => {},
    dispose: async () => {},
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function gatewayWithCompletion() {
  const completion = deferred<CodexLoginResult>()
  const session: CodexLoginSession = {
    pending: {
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    },
    completion: completion.promise,
    cancel: async () => ({ kind: "cancelled" }),
    stop: async () => ({ kind: "cancelled" }),
  }
  const gateway: UsageCodexGateway = {
    read: async () => SIGNED_OUT,
    startLogin: async () => session,
    logout: async () => {},
    clearLocalAuth: async () => {},
    dispose: async () => {},
  }
  return { gateway, completion }
}

function engineFor(gateway: UsageCodexGateway): UsageEngine {
  return new UsageEngine({
    account: account(),
    gateway,
    timers: systemTimers,
    now: () => Date.now(),
  })
}

describe("UsageEngine login errors", () => {
  it.each<CodexErrorCode>([
    "process-failed",
    "setup-failed",
    "timeout",
    "protocol-error",
    "process-exited",
    "invalid-response",
    "login-failed",
  ])("keeps %s when login start fails", async (code) => {
    const engine = engineFor(gatewayWithStartError(code))
    await engine.start()
    await engine.startLogin()
    await vi.waitFor(() => expect(engine.current()?.state).toBe("signed-out"))
    expect(engine.current()).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: code,
      lastReadError: null,
    })
  })

  it.each<CodexErrorCode>(["codex-not-found", "codex-unsupported"])(
    "shows %s as a state when login start fails",
    async (code) => {
      const engine = engineFor(gatewayWithStartError(code))
      await engine.start()
      await engine.startLogin()
      await vi.waitFor(() => expect(engine.current()?.state).toBe("signed-out"))
      expect(engine.current()).toMatchObject({
        state: "signed-out",
        pendingLogin: null,
        lastLoginError: code,
        lastReadError: null,
      })
    },
  )

  it.each<CodexErrorCode>([
    "process-failed",
    "setup-failed",
    "timeout",
    "protocol-error",
    "process-exited",
    "invalid-response",
    "login-failed",
    "login-timed-out",
  ])("keeps %s when login completion fails", async (code) => {
    const fake = gatewayWithCompletion()
    const engine = engineFor(fake.gateway)
    await engine.start()
    await engine.startLogin()
    fake.completion.resolve({ kind: "failed", code })
    await vi.waitFor(() => expect(engine.current()?.state).toBe("signed-out"))
    expect(engine.current()).toMatchObject({
      state: "signed-out",
      lastLoginError: code,
      lastReadError: null,
    })
  })
})
