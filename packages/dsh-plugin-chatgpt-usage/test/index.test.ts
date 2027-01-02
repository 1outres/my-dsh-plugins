import { describe, expect, it, vi } from "vitest"
import { ACCOUNT_SERVICE } from "../src/host/dependency"

const engineMock = vi.hoisted(() => {
  const instances: {
    options: Record<string, unknown>
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
  }[] = []
  class UsageEngine {
    readonly options: Record<string, unknown>
    readonly start = vi.fn(async () => {})
    readonly stop = vi.fn(async () => {})
    constructor(options: Record<string, unknown>) {
      this.options = options
      instances.push(this)
    }
  }
  return { instances, UsageEngine }
})

const serviceMock = vi.hoisted(() => {
  const instances: { ctx: unknown; engine: unknown }[] = []
  class ChatGPTUsageService {
    constructor(ctx: unknown, engine: unknown) {
      instances.push({ ctx, engine })
    }
  }
  return { instances, ChatGPTUsageService }
})

const gatewayMock = vi.hoisted(() => {
  const instances: { options: Record<string, unknown> }[] = []
  class CodexGateway {
    readonly options: Record<string, unknown>
    constructor(options: Record<string, unknown>) {
      this.options = options
      instances.push(this)
    }
  }
  return { instances, CodexGateway }
})

const runtimeMock = vi.hoisted(() => ({ createDshCodexRuntime: vi.fn(() => "runtime") }))
const homeMock = vi.hoisted(() => ({ codexHomePath: vi.fn(() => "/dsh/data/codex-home") }))

vi.mock("../src/host/usage/engine", () => ({ UsageEngine: engineMock.UsageEngine }))
vi.mock("../src/host/service", () => ({ ChatGPTUsageService: serviceMock.ChatGPTUsageService }))
vi.mock("../src/host/codex/gateway", () => ({ CodexGateway: gatewayMock.CodexGateway }))
vi.mock("../src/host/codex/dsh-runtime", () => ({
  createDshCodexRuntime: runtimeMock.createDshCodexRuntime,
}))
vi.mock("../src/host/codex/home", () => ({ codexHomePath: homeMock.codexHomePath }))

import { apply, inject, name } from "../src/index"

function setup() {
  const account = {
    currentEmail: async () => null,
    subscribe: () => () => {},
    onAnswerEnded: () => () => {},
  }
  const effects: (() => unknown)[] = []
  const subprocess = { marker: "subprocess" }
  const ctx = {
    get: (key: string) => (key === ACCOUNT_SERVICE ? account : undefined),
    subprocess,
    effect: (run: () => (() => unknown) | undefined) => {
      const dispose = run()
      if (typeof dispose === "function") effects.push(dispose)
    },
  }
  return { account, ctx, subprocess, effects }
}

describe("plugin entry", () => {
  it("needs the account service and subprocess service", () => {
    expect(name).toBe("chatgpt-usage")
    expect(inject).toEqual([ACCOUNT_SERVICE, "subprocess"])
  })

  it("refuses to start without the account service", () => {
    expect(() =>
      apply(
        {
          get: () => undefined,
          subprocess: {},
          effect: () => {},
        } as never,
        { command: { get: () => "codex" } },
      ),
    ).toThrow("chatgptSubscriptionAccount")
  })

  it("wires the gateway, engine and service and stops the engine", () => {
    const harness = setup()
    apply(harness.ctx as never, { command: { get: () => "codex-custom" } })
    expect(runtimeMock.createDshCodexRuntime).toHaveBeenCalledWith(harness.subprocess)
    expect(gatewayMock.instances).toHaveLength(1)
    expect(gatewayMock.instances[0]?.options).toMatchObject({
      runtime: "runtime",
      command: "codex-custom",
      codexHome: "/dsh/data/codex-home",
      processEnv: process.env,
    })
    expect(engineMock.instances).toHaveLength(1)
    expect(engineMock.instances[0]?.options).toMatchObject({
      account: harness.account,
      gateway: gatewayMock.instances[0],
    })
    expect(typeof engineMock.instances[0]?.options.now).toBe("function")
    expect(serviceMock.instances).toHaveLength(1)
    expect(serviceMock.instances[0]?.engine).toBe(engineMock.instances[0])
    expect(engineMock.instances[0]?.start).toHaveBeenCalledTimes(1)
    const dispose = harness.effects[0]
    if (dispose === undefined) throw new Error("no dispose effect")
    dispose()
    expect(engineMock.instances[0]?.stop).toHaveBeenCalledTimes(1)
  })
})
