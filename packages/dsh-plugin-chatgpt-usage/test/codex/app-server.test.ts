import { PassThrough } from "node:stream"
import { describe, expect, it, vi } from "vitest"
import packageJson from "../../package.json"
import { CodexAppServer } from "../../src/host/codex/app-server"
import { JsonRpcConnection, type JsonRpcProcess } from "../../src/host/codex/jsonrpc"
import type { Timers } from "../../src/host/timers"

const timers: Timers = {
  after: () => () => {},
}

function fakeProcess() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const sent: Record<string, unknown>[] = []
  let buffer = ""
  stdin.on("data", (chunk: Buffer | string) => {
    buffer += String(chunk)
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of lines) {
      if (line !== "") sent.push(JSON.parse(line) as Record<string, unknown>)
    }
  })
  let finish: (value: { exitCode: number | null; signal: null }) => void = () => {}
  const done = new Promise<{ exitCode: number | null; signal: null }>((resolve) => {
    finish = resolve
  })
  const process: JsonRpcProcess = { stdin, stdout, done }
  return {
    process,
    sent,
    respond(value: unknown) {
      stdout.write(`${JSON.stringify(value)}\n`)
    },
    notify(method: string, params: unknown) {
      stdout.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`)
    },
    exit() {
      stdout.end()
      finish({ exitCode: 0, signal: null })
    },
  }
}

function harness() {
  const fake = fakeProcess()
  const connection = new JsonRpcConnection(fake.process, { timers })
  const server = new CodexAppServer(connection)
  return { fake, connection, server }
}

async function answer(
  fake: ReturnType<typeof fakeProcess>,
  index: number,
  result: unknown,
): Promise<void> {
  await vi.waitFor(() => expect(fake.sent).toHaveLength(index + 1))
  fake.respond({ jsonrpc: "2.0", id: fake.sent[index]?.id, result })
}

describe("CodexAppServer", () => {
  it("initializes with client info and announces initialized", async () => {
    const { fake, server } = harness()
    const initializing = server.initialize()
    await answer(fake, 0, {
      userAgent: "codex-cli/0.180.0",
      codexHome: "/home/user/.dsh/data/chatgpt-usage/codex-home",
      platformFamily: "unix",
      platformOs: "linux",
    })
    await initializing
    expect(fake.sent[0]).toMatchObject({
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        clientInfo: {
          name: "deepseek-harness",
          title: "DeepSeek Harness",
          version: packageJson.version,
        },
        capabilities: null,
      },
    })
    expect(fake.sent[1]).toEqual({ jsonrpc: "2.0", method: "initialized" })
  })

  it("reads a signed-out account and a chatgpt account", async () => {
    const { fake, server } = harness()
    const signedOut = server.readAccount()
    await answer(fake, 0, { account: null, userId: null, requiresOpenaiAuth: true })
    await expect(signedOut).resolves.toBeNull()

    const signedIn = server.readAccount()
    await answer(fake, 1, {
      account: {
        type: "chatgpt",
        email: "codex@example.com",
        planType: "pro",
        workspaceName: "Personal",
      },
      userId: "user-1",
      requiresOpenaiAuth: false,
    })
    await expect(signedIn).resolves.toEqual({ email: "codex@example.com", planType: "pro" })
    expect(fake.sent[0]?.params).toEqual({ refreshToken: false })
  })

  it("treats a non-chatgpt account as signed out", async () => {
    const { fake, server } = harness()
    const reading = server.readAccount()
    await answer(fake, 0, { account: { type: "apiKey" }, userId: null, requiresOpenaiAuth: false })
    await expect(reading).resolves.toBeNull()
  })

  it("reads the rate limits with reset credit details excluded", async () => {
    const { fake, server } = harness()
    const reading = server.readRateLimits()
    await answer(fake, 0, {
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1800000000 },
        secondary: null,
        credits: { hasCredits: true, unlimited: false, balance: "1000.0000000000" },
        planType: "pro",
      },
      rateLimitsByLimitId: null,
    })
    await expect(reading).resolves.toEqual({
      primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1800000000 },
      secondary: null,
      credits: { hasCredits: true, unlimited: false, balance: "1000.0000000000" },
      planType: "pro",
    })
    expect(fake.sent[0]?.params).toEqual({ excludeResetCreditDetails: true })
  })

  it("starts a device-code login and waits for its completion", async () => {
    const { fake, server } = harness()
    const starting = server.startDeviceLogin()
    await answer(fake, 0, {
      type: "chatgptDeviceCode",
      loginId: "login-1",
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    })
    const login = await starting
    expect(login).toEqual({
      type: "chatgptDeviceCode",
      loginId: "login-1",
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    })
    expect(fake.sent[0]).toMatchObject({
      method: "account/login/start",
      params: { type: "chatgptDeviceCode" },
    })
    const waiting = server.waitForLoginCompleted("login-1")
    fake.notify("account/login/completed", {
      loginId: "another-login",
      success: false,
      error: "ignored",
    })
    fake.notify("account/login/completed", {
      loginId: "login-1",
      success: true,
      error: null,
    })
    await expect(waiting).resolves.toEqual({ success: true, error: null })
  })

  it("uses a completion that arrived before the wait started", async () => {
    const { fake, server } = harness()
    const starting = server.startDeviceLogin()
    await answer(fake, 0, {
      type: "chatgptDeviceCode",
      loginId: "login-1",
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    })
    await starting
    fake.notify("account/login/completed", { loginId: "login-1", success: false, error: "expired" })
    await expect(server.waitForLoginCompleted("login-1")).resolves.toEqual({
      success: false,
      error: "expired",
    })
  })

  it("rejects the login wait when the notification is invalid or the process exits", async () => {
    const first = harness()
    const starting = first.server.startDeviceLogin()
    await answer(first.fake, 0, {
      type: "chatgptDeviceCode",
      loginId: "login-1",
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "ABCD-1234",
    })
    await starting
    const waiting = first.server.waitForLoginCompleted("login-1")
    first.fake.notify("account/login/completed", { loginId: "login-1" })
    await expect(waiting).rejects.toMatchObject({ code: "protocol-error" })

    const second = harness()
    const secondStarting = second.server.startDeviceLogin()
    await answer(second.fake, 0, {
      type: "chatgptDeviceCode",
      loginId: "login-2",
      verificationUrl: "https://auth.openai.com/codex/device",
      userCode: "EFGH-5678",
    })
    await secondStarting
    const secondWaiting = second.server.waitForLoginCompleted("login-2")
    second.fake.exit()
    await expect(secondWaiting).rejects.toMatchObject({ code: "process-exited" })
  })

  it("cancels a login and logs out", async () => {
    const { fake, server } = harness()
    const canceling = server.cancelLogin("login-1")
    await answer(fake, 0, { status: "canceled" })
    await canceling
    expect(fake.sent[0]).toMatchObject({
      method: "account/login/cancel",
      params: { loginId: "login-1" },
    })
    const loggingOut = server.logout()
    await answer(fake, 1, {})
    await loggingOut
    expect(fake.sent[1]).toMatchObject({ method: "account/logout" })
    expect(fake.sent[1]).not.toHaveProperty("params")
  })

  it("rejects an invalid response", async () => {
    const { fake, server } = harness()
    const starting = server.startDeviceLogin()
    await vi.waitFor(() => expect(fake.sent).toHaveLength(1))
    fake.respond({
      jsonrpc: "2.0",
      id: fake.sent[0]?.id,
      result: { type: "chatgpt", authUrl: "https://example.com" },
    })
    await expect(starting).rejects.toMatchObject({ code: "invalid-response" })
  })
})
