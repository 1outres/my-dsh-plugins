import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CodexGateway, DEVICE_CODE_TTL_MS } from "../../src/host/codex/gateway"
import { systemTimers } from "../../src/host/timers"
import { UsageEngine } from "../../src/host/usage/engine"
import type { ChatGPTSubscriptionAccount, UsageStatus } from "../../src/shared/contract"
import { type FakeCodexOptions, FakeCodexRuntime } from "../support/fake-codex"

const NOW = 1_800_000_000_000

interface FakeAccount extends ChatGPTSubscriptionAccount {
  setEmail(email: string | null): void
  answerEnded(): void
}

function fakeAccount(initial: string | null = null): FakeAccount {
  let email = initial
  const emailListeners = new Set<(value: string | null) => void>()
  const answerListeners = new Set<() => void>()
  return {
    currentEmail: async () => email,
    subscribe(listener) {
      emailListeners.add(listener)
      return () => {
        emailListeners.delete(listener)
      }
    },
    onAnswerEnded(listener) {
      answerListeners.add(listener)
      return () => {
        answerListeners.delete(listener)
      }
    },
    setEmail(next) {
      email = next
      for (const listener of [...emailListeners]) listener(next)
    },
    answerEnded() {
      for (const listener of [...answerListeners]) listener()
    },
  }
}

let home = ""

beforeEach(async () => {
  home = join(await mkdtemp(join(tmpdir(), "chatgpt-usage-engine-")), "codex-home")
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  vi.setSystemTime(NOW)
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(join(home, ".."), { recursive: true, force: true })
})

function setup(
  runtimeOptions: FakeCodexOptions = {},
  options: { chatgptEmail?: string | null } = {},
) {
  const runtime = new FakeCodexRuntime(runtimeOptions)
  const gateway = new CodexGateway({
    runtime,
    command: "codex",
    codexHome: home,
    timers: systemTimers,
    processEnv: {},
    requestTimeoutMs: 1_000_000,
  })
  const account = fakeAccount(options.chatgptEmail ?? null)
  const engine = new UsageEngine({
    account,
    gateway,
    timers: systemTimers,
    now: () => Date.now(),
  })
  return { runtime, gateway, account, engine }
}

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  }
}

function waitForStatus(
  engine: UsageEngine,
  predicate: (status: UsageStatus) => boolean,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const check = (): void => {
      const status = engine.current()
      if (status === null || !predicate(status)) return
      off()
      resolve()
    }
    const off = engine.subscribe(check)
    check()
  })
}

describe("UsageEngine", () => {
  it("reads the limits at start when Codex is signed in", async () => {
    const harness = setup(
      { account: { email: "codex@example.com", planType: "pro" } },
      { chatgptEmail: "ChatGPT@Example.com" },
    )
    await harness.engine.start()
    expect(harness.engine.current()).toEqual({
      state: "ready",
      codexAccount: "signed-in",
      codexEmail: "codex@example.com",
      chatgptEmail: "ChatGPT@Example.com",
      accountMismatch: true,
      pendingLogin: null,
      snapshot: {
        observedAt: NOW,
        windows: [{ usedPercent: 0, durationMins: 10080, resetsAt: 1800000000000 }],
        credits: { hasCredits: true, unlimited: false, balance: "1000.0000000000" },
        planType: "pro",
      },
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: null,
    })
    expect(harness.runtime.processes).toHaveLength(1)
  })

  it("stays signed out without reading limits when Codex has no account", async () => {
    const harness = setup({ account: null }, { chatgptEmail: "chatgpt@example.com" })
    await harness.engine.start()
    expect(harness.engine.current()).toMatchObject({
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      chatgptEmail: "chatgpt@example.com",
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
    })
    expect(harness.runtime.processes[0]?.requests.map((request) => request.method)).toEqual([
      "initialize",
      "account/read",
    ])
  })

  it("reports a missing Codex executable", async () => {
    const harness = setup({ missingExecutable: true })
    await harness.engine.start()
    expect(harness.engine.current()).toMatchObject({
      state: "codex-not-found",
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
    })
    expect(harness.runtime.processes).toHaveLength(0)
  })

  it("reports an unsupported Codex app server", async () => {
    const harness = setup({
      accountFailure: { code: -32601, message: "Method not found" },
    })
    await harness.engine.start()
    expect(harness.engine.current()).toMatchObject({
      state: "codex-unsupported",
      lastLoginError: null,
      lastReadError: null,
    })
  })

  it("reports a failed first read with a stable code", async () => {
    const harness = setup({
      account: { email: "codex@example.com", planType: "pro" },
      rateLimitsFailure: { code: -32600, message: "failed" },
    })
    await harness.engine.start()
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      snapshot: null,
      stale: false,
      lastReadError: "read-failed",
    })
  })

  it("keeps the last good snapshot when a read fails", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    const snapshot = harness.engine.current()?.snapshot
    harness.runtime.rateLimitsFailure = { code: -32600, message: "failed" }
    await harness.engine.refresh()
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      snapshot,
      stale: true,
      lastReadError: "read-failed",
    })
  })

  it("replaces the snapshot on a later successful read", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    harness.runtime.rateLimits = {
      primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1800000000 },
      secondary: { usedPercent: 18, windowDurationMins: 10080, resetsAt: 1800000000 },
      credits: null,
      planType: "plus",
    }
    vi.setSystemTime(NOW + 5_000)
    await harness.engine.refresh()
    expect(harness.engine.current()?.snapshot).toEqual({
      observedAt: NOW + 5_000,
      windows: [
        { usedPercent: 42, durationMins: 300, resetsAt: 1800000000000 },
        { usedPercent: 18, durationMins: 10080, resetsAt: 1800000000000 },
      ],
      credits: null,
      planType: "plus",
    })
  })

  it("always reads on an explicit refresh", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.refresh()
    expect(harness.runtime.processes).toHaveLength(2)
  })

  it("reads when the popover opens only after fifteen seconds", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.openPopover()
    expect(harness.runtime.processes).toHaveLength(1)
    vi.setSystemTime(NOW + 15_000)
    await harness.engine.openPopover()
    expect(harness.runtime.processes).toHaveLength(1)
    vi.setSystemTime(NOW + 15_001)
    await harness.engine.openPopover()
    expect(harness.runtime.processes).toHaveLength(2)
  })

  it("runs one trailing read for answer-ended events within sixty seconds", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    harness.account.answerEnded()
    harness.account.answerEnded()
    harness.account.answerEnded()
    await flush()
    expect(harness.runtime.processes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(harness.runtime.processes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await harness.runtime.waitForSpawn(2)
  })

  it("reads at once after answer-ended when the last read is old enough", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    await vi.advanceTimersByTimeAsync(60_000)
    harness.account.answerEnded()
    await harness.runtime.waitForSpawn(2)
  })

  it("shares one read between concurrent requests", async () => {
    const harness = setup({
      account: { email: "codex@example.com", planType: "pro" },
      holdMethods: ["account/rateLimits/read"],
    })
    const starting = harness.engine.start()
    await harness.runtime.waitForHeld(1)
    expect(harness.runtime.held).toHaveLength(1)
    const refreshing = harness.engine.refresh()
    const opening = harness.engine.openPopover()
    await flush()
    expect(harness.runtime.processes).toHaveLength(1)
    harness.runtime.releaseHeld()
    await Promise.all([starting, refreshing, opening])
    expect(harness.runtime.processes).toHaveLength(1)
  })

  it("updates the mismatch flag when the ChatGPT account changes", async () => {
    const harness = setup(
      { account: { email: "User@Example.com", planType: "pro" } },
      { chatgptEmail: "user@example.com" },
    )
    await harness.engine.start()
    expect(harness.engine.current()?.accountMismatch).toBe(false)
    harness.account.setEmail("other@example.com")
    expect(harness.engine.current()?.accountMismatch).toBe(true)
    expect(harness.runtime.processes).toHaveLength(1)
  })

  it("signs in with a device code and reads after completion", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    const status = await harness.engine.startLogin()
    expect(status).toMatchObject({
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + DEVICE_CODE_TTL_MS,
      },
    })
    harness.runtime.account = { email: "codex@example.com", planType: "pro" }
    harness.runtime.completeLogin(true)
    await waitForStatus(harness.engine, (status) => status.state === "ready")
    expect(harness.engine.current()).toMatchObject({
      state: "ready",
      codexAccount: "signed-in",
      pendingLogin: null,
      codexEmail: "codex@example.com",
    })
    expect(harness.runtime.processes).toHaveLength(3)
  })

  it("cancels a pending login", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    await harness.engine.startLogin()
    const status = await harness.engine.cancelLogin()
    expect(status).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: null,
      lastReadError: null,
    })
    expect(
      harness.runtime.processes[1]?.requests.some((r) => r.method === "account/login/cancel"),
    ).toBe(true)
  })

  it("times out a pending login", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    await harness.engine.startLogin()
    await vi.advanceTimersByTimeAsync(DEVICE_CODE_TTL_MS)
    await waitForStatus(harness.engine, (status) => status.state === "signed-out")
    expect(harness.engine.current()).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: "login-timed-out",
    })
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("replaces a pending login with a new start", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    const first = await harness.engine.startLogin()
    const second = await harness.engine.startLogin()
    expect(second?.state).toBe("signing-in")
    expect(second?.pendingLogin?.userCode).toBe("ABCD-1234")
    expect(first?.pendingLogin).not.toBeNull()
    expect(harness.runtime.processes[1]?.live).toBe(false)
    expect(harness.runtime.processes).toHaveLength(4)
  })

  it("reports a login that cannot start", async () => {
    const harness = setup({
      account: null,
      loginStartFailure: { code: -32601, message: "Method not found" },
    })
    await harness.engine.start()
    await harness.engine.startLogin()
    await waitForStatus(harness.engine, (status) => status.state === "signed-out")
    expect(harness.engine.current()).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: "codex-unsupported",
      lastReadError: null,
    })
  })

  it("logs out and clears the local Codex login", async () => {
    const harness = setup({ account: { email: "codex@example.com", planType: "pro" } })
    await harness.engine.start()
    await writeFile(join(home, "auth.json"), "{}")
    const status = await harness.engine.logout()
    expect(status).toMatchObject({
      state: "signed-out",
      codexAccount: "signed-out",
      codexEmail: null,
      snapshot: null,
      notice: null,
    })
    expect(existsSync(join(home, "auth.json"))).toBe(false)
  })

  it("clears the local login and shows a notice when logout fails", async () => {
    const harness = setup({
      account: { email: "codex@example.com", planType: "pro" },
      logoutFailure: { code: -32600, message: "failed" },
    })
    await harness.engine.start()
    await writeFile(join(home, "auth.json"), "{}")
    const status = await harness.engine.logout()
    expect(status).toMatchObject({
      state: "signed-out",
      codexEmail: null,
      snapshot: null,
      notice: "logout-failed",
    })
    expect(existsSync(join(home, "auth.json"))).toBe(false)
  })

  it("cancels a pending login before logging out", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    await harness.engine.startLogin()
    const status = await harness.engine.logout()
    expect(status).toMatchObject({ state: "signed-out", pendingLogin: null })
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("stops the login process and ignores later events", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    await harness.engine.startLogin()
    await harness.engine.stop()
    expect(harness.runtime.processes[1]?.live).toBe(false)
    harness.account.answerEnded()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(harness.runtime.processes).toHaveLength(2)
  })

  it("shows loading at start before the first read finishes", async () => {
    const harness = setup({
      account: { email: "codex@example.com", planType: "pro" },
      holdMethods: ["account/read"],
    })
    const starting = harness.engine.start()
    expect(harness.engine.current()).toMatchObject({
      state: "loading",
      codexEmail: null,
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: null,
    })
    await harness.runtime.waitForHeld(1)
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await starting
    expect(harness.engine.current()?.state).toBe("ready")
  })

  it("shows signing-in while starting and fills the code when it arrives", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    expect(harness.engine.current()).toMatchObject({
      state: "signing-in",
      pendingLogin: null,
      codexAccount: "signed-out",
      lastLoginError: null,
      lastReadError: null,
      notice: null,
    })
    await harness.runtime.waitForHeld(1)
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await starting
    expect(harness.engine.current()).toMatchObject({
      state: "signing-in",
      pendingLogin: {
        verificationUrl: "https://auth.openai.com/codex/device",
        userCode: "ABCD-1234",
        expiresAt: NOW + DEVICE_CODE_TTL_MS,
      },
    })
  })

  it("replaces a login that is still starting", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const first = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const second = harness.engine.startLogin()
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await second
    await first
    expect(harness.engine.current()).toMatchObject({
      state: "signing-in",
      pendingLogin: { userCode: "ABCD-1234" },
    })
    expect(harness.runtime.processes).toHaveLength(4)
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("cancels while starting without waiting for the request timeout", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const status = await harness.engine.cancelLogin()
    expect(status).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: null,
      lastReadError: null,
    })
    await starting
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("logs out while a login is still starting", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const status = await harness.engine.logout()
    expect(status).toMatchObject({ state: "signed-out", pendingLogin: null })
    await starting
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("stops while a login is still starting", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    await harness.engine.stop()
    await starting
    expect(harness.runtime.processes[1]?.live).toBe(false)
  })

  it("returns at once for a read asked while starting and runs one read after login", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const count = harness.runtime.processes.length
    const first = harness.engine.refresh()
    const second = harness.engine.refresh()
    await expect(first).resolves.toMatchObject({ state: "signing-in", pendingLogin: null })
    await expect(second).resolves.toMatchObject({ state: "signing-in", pendingLogin: null })
    expect(harness.runtime.processes).toHaveLength(count)
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await starting
    expect(harness.runtime.processes).toHaveLength(count)
    harness.runtime.account = { email: "codex@example.com", planType: "pro" }
    harness.runtime.completeLogin(true)
    await waitForStatus(harness.engine, (status) => status.state === "ready")
    expect(harness.runtime.processes).toHaveLength(count + 1)
  })

  it("runs one deferred read after a cancelled login", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const starting = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const count = harness.runtime.processes.length
    const refresh = harness.engine.refresh()
    await expect(refresh).resolves.toMatchObject({ state: "signing-in", pendingLogin: null })
    await harness.engine.cancelLogin()
    await starting
    await harness.runtime.waitForSpawn(count + 1)
    expect(harness.engine.current()?.state).toBe("signed-out")
  })

  it("clears the old account and shows loading until the first read after login", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.holdMethods.add("account/read")
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.completeLogin(true)
    await harness.runtime.waitForHeld(1)
    const status = harness.engine.current()
    expect(status).toMatchObject({
      state: "loading",
      codexEmail: null,
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: null,
      pendingLogin: null,
      accountMismatch: false,
    })
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await waitForStatus(harness.engine, (status) => status.state === "ready")
    expect(harness.engine.current()?.codexEmail).toBe("b@example.com")
  })

  it("shows the error state when the read after a successful login fails", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.rateLimitsFailure = { code: -32600, message: "failed" }
    harness.runtime.completeLogin(true)
    await waitForStatus(harness.engine, (status) => status.state === "error")
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      codexAccount: "signed-in",
      codexEmail: "b@example.com",
      snapshot: null,
      stale: false,
      lastReadError: "read-failed",
    })
  })

  it("clears old account data when a read returns another Codex email", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    harness.runtime.rateLimitsFailure = { code: -32600, message: "failed" }
    await harness.engine.refresh()
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      stale: true,
      lastReadError: "read-failed",
    })
    harness.runtime.rateLimitsFailure = null
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    await harness.engine.refresh()
    expect(harness.engine.current()).toMatchObject({
      state: "ready",
      codexEmail: "b@example.com",
      stale: false,
      lastLoginError: null,
      lastReadError: null,
      notice: null,
    })
  })

  it("treats a cancel that loses the race as a completed login and clears the logout notice", async () => {
    const harness = setup({
      account: { email: "a@example.com", planType: "pro" },
      logoutFailure: { code: -32600, message: "failed" },
    })
    await harness.engine.start()
    await writeFile(join(home, "auth.json"), "{}")
    const loggedOut = await harness.engine.logout()
    expect(loggedOut).toMatchObject({ state: "signed-out", notice: "logout-failed" })
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.logoutFailure = null
    await harness.engine.startLogin()
    harness.runtime.completeLogin(true)
    const cancel = harness.engine.cancelLogin()
    await cancel
    await waitForStatus(harness.engine, (status) => status.state === "ready")
    expect(harness.engine.current()).toMatchObject({
      state: "ready",
      codexEmail: "b@example.com",
      notice: null,
      lastLoginError: null,
      lastReadError: null,
    })
  })

  it("keeps process-failed when the login process cannot spawn", async () => {
    const harness = setup({ account: null })
    await harness.engine.start()
    harness.runtime.spawn = () => {
      throw new Error("spawn refused")
    }
    await harness.engine.startLogin()
    await waitForStatus(harness.engine, (status) => status.state === "error")
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      pendingLogin: null,
      lastLoginError: "process-failed",
      lastReadError: "process-failed",
    })
  })

  it("uses login-failed only when Codex rejects the login request", async () => {
    const harness = setup({
      account: null,
      loginStartFailure: { code: -32600, message: "login rejected" },
    })
    await harness.engine.start()
    await harness.engine.startLogin()
    await waitForStatus(harness.engine, (status) => status.state === "signed-out")
    expect(harness.engine.current()).toMatchObject({
      state: "signed-out",
      pendingLogin: null,
      lastLoginError: "login-failed",
    })
  })

  it("reads the account after a cancelled login that completed on the server", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    const status = await harness.engine.cancelLogin()
    expect(status).toMatchObject({
      state: "ready",
      codexEmail: "b@example.com",
      pendingLogin: null,
      lastLoginError: null,
      lastReadError: null,
    })
  })

  it("clears old account data when the account changes and the limits read fails", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.rateLimitsFailure = { code: -32600, message: "failed" }
    await harness.engine.refresh()
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      codexAccount: "signed-in",
      codexEmail: "b@example.com",
      snapshot: null,
      stale: false,
      lastLoginError: null,
      lastReadError: "read-failed",
    })
  })

  it("lets logout win over a login that is still starting", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const first = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const second = harness.engine.startLogin()
    const status = await harness.engine.logout()
    expect(status).toMatchObject({ state: "signed-out", pendingLogin: null })
    await Promise.all([first, second])
    expect(harness.runtime.processes.every((process) => !process.live)).toBe(true)
  })

  it("ends logout first when a login starts after it", async () => {
    const harness = setup({
      account: { email: "a@example.com", planType: "pro" },
      holdMethods: ["account/logout"],
    })
    await harness.engine.start()
    const logout = harness.engine.logout()
    await harness.runtime.waitForHeld(1)
    const starting = harness.engine.startLogin()
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    await logout
    await starting
    expect(harness.engine.current()).toMatchObject({
      state: "signing-in",
      pendingLogin: { userCode: "ABCD-1234" },
    })
    expect(
      harness.runtime.processes[1]?.requests.some((request) => request.method === "account/logout"),
    ).toBe(true)
    expect(
      harness.runtime.processes[2]?.requests.some(
        (request) => request.method === "account/login/start",
      ),
    ).toBe(true)
  })

  it("lets logout win after two login starts", async () => {
    const harness = setup({ account: null, holdMethods: ["account/login/start"] })
    await harness.engine.start()
    const first = harness.engine.startLogin()
    await harness.runtime.waitForHeld(1)
    const second = harness.engine.startLogin()
    const status = await harness.engine.logout()
    expect(status).toMatchObject({ state: "signed-out", pendingLogin: null })
    await Promise.all([first, second])
    expect(harness.runtime.processes.every((process) => !process.live)).toBe(true)
  })

  it("stops while a logout process is waiting", async () => {
    const harness = setup({
      account: { email: "a@example.com", planType: "pro" },
      holdMethods: ["account/logout"],
    })
    await harness.engine.start()
    const logout = harness.engine.logout()
    await harness.runtime.waitForHeld(1)
    await harness.engine.stop()
    await logout
    expect(harness.runtime.processes.every((process) => !process.live)).toBe(true)
  })

  it("does not leave loading when cancel arrives during the post-login read", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.holdMethods.add("account/read")
    harness.runtime.completeLogin(true)
    await harness.runtime.waitForHeld(1)
    expect(harness.engine.current()?.state).toBe("loading")
    const cancel = harness.engine.cancelLogin()
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    const after = await cancel
    expect(after).toMatchObject({
      state: "ready",
      codexAccount: "signed-in",
      codexEmail: "b@example.com",
      lastReadError: null,
    })
  })

  it("ends in error when cancel arrives during a failing post-login read", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.rateLimitsFailure = { code: -32600, message: "failed" }
    harness.runtime.holdMethods.add("account/read")
    harness.runtime.completeLogin(true)
    await harness.runtime.waitForHeld(1)
    const cancel = harness.engine.cancelLogin()
    harness.runtime.holdMethods.clear()
    harness.runtime.releaseHeld()
    const after = await cancel
    expect(after).toMatchObject({
      state: "error",
      codexAccount: "signed-in",
      codexEmail: "b@example.com",
      lastLoginError: null,
      lastReadError: "read-failed",
    })
  })

  it("keeps the account unknown when the first read after a finished login fails", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.accountFailure = { code: -32600, message: "failed" }
    harness.runtime.completeLogin(true)
    await waitForStatus(harness.engine, (status) => status.state === "error")
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      codexAccount: "unknown",
      lastReadError: "read-failed",
    })
  })

  it("ends loading when stopped during the post-login read", async () => {
    const harness = setup({ account: { email: "a@example.com", planType: "pro" } })
    await harness.engine.start()
    await harness.engine.startLogin()
    harness.runtime.account = { email: "b@example.com", planType: "pro" }
    harness.runtime.holdMethods.add("account/read")
    harness.runtime.completeLogin(true)
    await harness.runtime.waitForHeld(1)
    expect(harness.engine.current()?.state).toBe("loading")
    await harness.engine.stop()
    expect(harness.engine.current()).toMatchObject({
      state: "error",
      lastReadError: "process-exited",
    })
    expect(harness.runtime.processes.every((process) => !process.live)).toBe(true)
  })
})
