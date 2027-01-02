import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CodexGateway } from "../../src/host/codex/gateway"
import type { Timers } from "../../src/host/timers"
import { DEFAULT_RATE_LIMITS, FakeCodexRuntime } from "../support/fake-codex"

const timers: Timers = {
  after: () => () => {},
}

const temporaryDirectories: string[] = []

async function temporaryHome(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "chatgpt-usage-gateway-"))
  temporaryDirectories.push(directory)
  return join(directory, "codex-home")
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

function gatewayFor(runtime: FakeCodexRuntime, codexHome: string): CodexGateway {
  return new CodexGateway({
    runtime,
    command: "codex",
    codexHome,
    timers,
    processEnv: { OPENAI_API_KEY: "ambient" },
  })
}

describe("CodexGateway", () => {
  it("reads a signed-out account and stops its process cleanly", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.read()).resolves.toEqual({ account: null, limits: null })
    expect(runtime.specs).toHaveLength(1)
    expect(runtime.specs[0]?.argv).toEqual(["/usr/bin/codex", "app-server"])
    expect(runtime.specs[0]?.cwd).toBe(home)
    expect(runtime.specs[0]?.env.CODEX_HOME).toBe(home)
    expect(runtime.specs[0]?.env.OPENAI_API_KEY).toBeUndefined()
    expect(runtime.processes[0]?.requests.map((request) => request.method)).toEqual([
      "initialize",
      "account/read",
    ])
    expect(runtime.processes[0]?.notifications.map((entry) => entry.method)).toEqual([
      "initialized",
    ])
    expect(runtime.processes[0]?.live).toBe(false)
    expect(runtime.processes[0]?.stdinEnded).toBe(true)
    expect(await readFile(join(home, "config.toml"), "utf8")).toBe(
      'cli_auth_credentials_store = "file"\n',
    )
  })

  it("reads the limits of a signed-in account in the same process", async () => {
    const runtime = new FakeCodexRuntime({
      account: { email: "codex@example.com", planType: "pro" },
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.read()).resolves.toEqual({
      account: { email: "codex@example.com", planType: "pro" },
      limits: DEFAULT_RATE_LIMITS,
    })
    expect(runtime.processes).toHaveLength(1)
    expect(runtime.processes[0]?.requests.map((request) => request.method)).toEqual([
      "initialize",
      "account/read",
      "account/rateLimits/read",
    ])
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("reports a missing executable without spawning", async () => {
    const runtime = new FakeCodexRuntime({ missingExecutable: true })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.read()).rejects.toMatchObject({ code: "codex-not-found" })
    expect(runtime.processes).toHaveLength(0)
  })

  it("refuses a symlinked Codex home with setup-failed", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const target = join(home, "..", "target")
    await mkdir(target)
    await symlink(target, home)
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.read()).rejects.toMatchObject({ code: "setup-failed" })
    expect(runtime.processes).toHaveLength(0)
  })

  it("reports the signed-out limits error", async () => {
    const runtime = new FakeCodexRuntime({
      account: { email: "codex@example.com", planType: "pro" },
      rateLimitsFailure: {
        code: -32600,
        message: "codex account authentication required to read rate limits",
      },
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.read()).resolves.toMatchObject({
      account: { email: "codex@example.com", planType: "pro" },
      limits: null,
      limitsError: { code: "not-signed-in" },
    })
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("reads the limits directly and reports the signed-out error", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.readRateLimits()).rejects.toMatchObject({ code: "not-signed-in" })
    expect(runtime.processes[0]?.requests.map((request) => request.method)).toEqual([
      "initialize",
      "account/rateLimits/read",
    ])
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("runs processes one after another", async () => {
    const runtime = new FakeCodexRuntime({
      account: { email: "codex@example.com", planType: "pro" },
      holdMethods: ["account/rateLimits/read"],
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const first = gateway.read()
    await vi.waitFor(() => expect(runtime.held).toHaveLength(1))
    const second = gateway.read()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(runtime.processes).toHaveLength(1)
    runtime.holdMethods.clear()
    runtime.releaseHeld()
    await expect(first).resolves.toMatchObject({
      account: { email: "codex@example.com" },
    })
    await expect(second).resolves.toMatchObject({
      account: { email: "codex@example.com" },
    })
    expect(runtime.processes).toHaveLength(2)
  })

  it("keeps the login process open until completion", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    expect(session.pending).toEqual({
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    })
    expect(runtime.processes).toHaveLength(1)
    expect(runtime.processes[0]?.live).toBe(true)
    runtime.completeLogin(true)
    await expect(session.completion).resolves.toEqual({ kind: "success" })
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("aborts a login that is still starting and frees the queue", async () => {
    const runtime = new FakeCodexRuntime({
      account: null,
      holdMethods: ["account/login/start"],
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const controller = new AbortController()
    const starting = gateway.startLogin(controller.signal)
    await vi.waitFor(() => expect(runtime.held).toHaveLength(1))
    controller.abort()
    await expect(starting).rejects.toMatchObject({ code: "cancelled" })
    expect(runtime.processes[0]?.live).toBe(false)
    runtime.holdMethods.clear()
    runtime.releaseHeld()
    await expect(gateway.read()).resolves.toEqual({ account: null, limits: null })
    expect(runtime.processes).toHaveLength(2)
  })

  it("cancels a pending login and sends the cancel request", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    await expect(session.cancel()).resolves.toEqual({ kind: "cancelled" })
    await expect(session.completion).resolves.toEqual({ kind: "cancelled" })
    expect(
      runtime.processes[0]?.requests.some((request) => request.method === "account/login/cancel"),
    ).toBe(true)
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("treats a cancel after a completed login as success", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    runtime.completeLogin(true)
    await expect(session.cancel()).resolves.toEqual({ kind: "success" })
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("reports a timed-out login completion", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    runtime.completeLogin(false, "device auth timed out after 15 minutes")
    await expect(session.completion).resolves.toEqual({
      kind: "failed",
      code: "login-timed-out",
    })
  })

  it("reports another login failure", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    runtime.completeLogin(false, "device auth failed")
    await expect(session.completion).resolves.toEqual({
      kind: "failed",
      code: "login-failed",
    })
  })

  it("waits for the login process before the next read", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    const reading = gateway.read()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(runtime.processes).toHaveLength(1)
    runtime.account = { email: "codex@example.com", planType: "pro" }
    runtime.completeLogin(true)
    await session.completion
    await expect(reading).resolves.toMatchObject({
      account: { email: "codex@example.com" },
    })
    expect(runtime.processes).toHaveLength(2)
  })

  it("logs out through the app server", async () => {
    const runtime = new FakeCodexRuntime({
      account: { email: "codex@example.com", planType: "pro" },
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await gateway.logout()
    expect(
      runtime.processes[0]?.requests.some((request) => request.method === "account/logout"),
    ).toBe(true)
    expect(runtime.account).toBeNull()
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("stops the process and reports a failed logout request", async () => {
    const runtime = new FakeCodexRuntime({
      account: { email: "codex@example.com", planType: "pro" },
      logoutFailure: { code: -32600, message: "logout failed" },
    })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await expect(gateway.logout()).rejects.toMatchObject({ code: "logout-failed" })
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("stops a pending login when the gateway is disposed", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    const session = await gateway.startLogin()
    await gateway.dispose()
    await expect(session.completion).resolves.toEqual({ kind: "cancelled" })
    expect(runtime.processes[0]?.live).toBe(false)
  })

  it("removes the local Codex login without reading it", async () => {
    const runtime = new FakeCodexRuntime({ account: null })
    const home = await temporaryHome()
    const gateway = gatewayFor(runtime, home)
    await gateway.read()
    await writeFile(join(home, "auth.json"), "{}")
    expect(existsSync(join(home, "auth.json"))).toBe(true)
    await gateway.clearLocalAuth()
    expect(existsSync(join(home, "auth.json"))).toBe(false)
    await expect(gateway.clearLocalAuth()).resolves.toBeUndefined()
  })
})
