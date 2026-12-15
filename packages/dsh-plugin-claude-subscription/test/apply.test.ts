import { basename } from "node:path"
import type { Context } from "@deepseek-ai/cordis"
import type { LlmAdapter, LlmConfigurableProvider } from "@deepseek-ai/dsh-llm"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NativeDeps } from "../src/contract"
import { FailureCode, NativeFailure } from "../src/errors"
import { FAST_MODE_DOMAIN } from "../src/fast-mode/domain"
import type { FastModeRecord } from "../src/fast-mode/store"
import { apply, Config, inject, name } from "../src/index"
import { discoverModels } from "../src/native/setup"
import { prepareRequest } from "../src/request/prepare"
import { imageRef } from "./support/attachments"

const fastModeMock = vi.hoisted(() => {
  const instances: { deps: unknown }[] = []
  class ClaudeSubscriptionFastModeService {
    readonly deps: unknown
    constructor(_ctx: unknown, deps: unknown) {
      this.deps = deps
      instances.push(this)
    }
  }
  return { instances, ClaudeSubscriptionFastModeService }
})

vi.mock("../src/fast-mode/service", () => ({
  ClaudeSubscriptionFastModeService: fastModeMock.ClaudeSubscriptionFastModeService,
}))
vi.mock("../src/native/setup", () => ({ discoverModels: vi.fn() }))
vi.mock("../src/native/run", () => ({ runNative: vi.fn() }))
vi.mock("../src/relay/relay", () => ({ createRelay: vi.fn() }))
vi.mock("../src/request/prepare", () => ({ prepareRequest: vi.fn() }))

const NAMESPACE = "claude-subscription-row"

describe("plugin entry", () => {
  let adapter: LlmAdapter
  let routes: string[]
  let directory: { entries: readonly LlmConfigurableProvider[]; history: string[] }
  let warn: ReturnType<typeof vi.fn>
  let getService: ReturnType<typeof vi.fn>
  let opened: unknown[]
  let domainClose: ReturnType<typeof vi.fn>
  let rows: Map<string, FastModeRecord>
  let effects: (() => void)[]
  const subprocess = { spawn: vi.fn(), resolveExecutable: vi.fn() }

  const table = {
    get: (sessionId: string) => rows.get(sessionId),
    put: async (sessionId: string, record: FastModeRecord) => {
      rows.set(sessionId, record)
    },
    delete: async (sessionId: string) => {
      rows.delete(sessionId)
    },
  }

  function start(
    raw: Record<string, unknown> = {},
    fiber: unknown = { entry: { options: { id: NAMESPACE } } },
  ) {
    const ctx = {
      llm: {
        registerAdapter: (providers: string[], registered: LlmAdapter) => {
          routes = providers
          adapter = registered
        },
        registerConfigurableProviders: (entries: readonly LlmConfigurableProvider[]) => {
          directory.entries = entries
          return {
            replace: (next: readonly LlmConfigurableProvider[]) => {
              directory.entries = next
              directory.history.push(next[0]?.error ?? "clear")
            },
          }
        },
      },
      subprocess,
      logger: { warn },
      get: getService,
      reflect: { provide: () => () => {} },
      effect: (run: () => (() => void) | undefined) => {
        const dispose = run()
        if (typeof dispose === "function") effects.push(dispose)
      },
      storageDomain: {
        open: async (spec: unknown) => {
          opened.push(spec)
          return { table: () => table, close: domainClose }
        },
      },
      fiber,
    }
    return apply(ctx as unknown as Context, Config(raw))
  }

  interface FastModeWiring {
    supports(model: string): Promise<boolean>
    store: {
      enabled(sessionId: string): boolean
      setEnabled(sessionId: string, enabled: boolean): Promise<void>
    }
  }

  function fastModeDeps(): FastModeWiring {
    const deps = fastModeMock.instances[0]?.deps
    if (deps === undefined) throw new Error("the fast mode service is not registered")
    return deps as FastModeWiring
  }

  function nativeDeps(): NativeDeps {
    return vi.mocked(discoverModels).mock.calls[0]?.[0] as NativeDeps
  }

  beforeEach(() => {
    vi.clearAllMocks()
    directory = { entries: [], history: [] }
    warn = vi.fn()
    getService = vi.fn()
    opened = []
    domainClose = vi.fn(async () => {})
    rows = new Map()
    effects = []
    fastModeMock.instances.length = 0
    vi.mocked(discoverModels).mockResolvedValue([
      { id: "opus", name: "Opus 5.5", supportsFastMode: true },
    ])
  })

  it("exports the plugin identity and needs its Host services", () => {
    expect(name).toBe("claude-subscription")
    expect(inject).toEqual(["llm", "subprocess", "storageDomain"])
  })

  it.each([
    ["a fiber with no entry", {}],
    ["an entry with no options", { entry: {} }],
    ["an entry with an empty id", { entry: { options: { id: "" } } }],
    ["an entry whose id is not text", { entry: { options: { id: 7 } } }],
  ])("fails activation for %s, because the settings row cannot be found", async (_name, fiber) => {
    await expect(start({}, fiber)).rejects.toThrow(/entry id/)
    expect(directory.entries).toEqual([])
  })

  it("registers the claude-subscription route", async () => {
    await start()
    expect(routes).toEqual(["claude-subscription"])
  })

  it("lists the route in the provider directory, under its settings row", async () => {
    await start()
    expect(directory.entries).toEqual([
      {
        provider: "claude-subscription",
        displayName: "Claude Subscription",
        settingsNs: NAMESPACE,
        settingsPath: [],
      },
    ])
  })

  it("wires the subprocess service and the built script next to the entry", async () => {
    await start()
    await adapter.listModels("claude-subscription")
    const native = nativeDeps()
    expect(native.subprocess).toBe(subprocess)
    expect(native.nodePath).toBe(process.execPath)
    expect(basename(native.inertMcpPath)).toBe("inert-mcp.js")
    expect(native.processEnv()).toBe(process.env)
  })

  it("reads settings on every call, so a change applies to the next one", async () => {
    await start({ command: "/opt/claude", readIdleTimeoutSeconds: 5 })
    await adapter.listModels("claude-subscription")
    expect(nativeDeps().settings()).toEqual({
      command: "/opt/claude",
      claudeConfigDir: "",
      claudeCodeTelemetry: true,
      readIdleTimeoutSeconds: 5,
    })
  })

  it("shows a discovery failure on the directory row and clears it afterwards", async () => {
    await start()
    const failure = new NativeFailure("Not logged in", FailureCode.invalidCredential)
    vi.mocked(discoverModels).mockRejectedValueOnce(failure)
    await expect(adapter.listModels("claude-subscription")).rejects.toBe(failure)
    expect(directory.entries[0]?.error).toBe("Not logged in")
    await adapter.listModels("claude-subscription")
    expect(directory.entries[0]).not.toHaveProperty("error")
  })

  it("does not touch the directory while nothing changes", async () => {
    await start()
    await adapter.listModels("claude-subscription")
    expect(directory.history).toEqual([])
  })

  it("opens the fast mode domain and closes it on teardown", async () => {
    await start()
    expect(opened).toEqual([FAST_MODE_DOMAIN])
    for (const dispose of effects) dispose()
    expect(domainClose).toHaveBeenCalledTimes(1)
  })

  it("registers the fast mode service with the adapter's model support", async () => {
    await start()
    expect(fastModeMock.instances).toHaveLength(1)
    const deps = fastModeDeps()
    await expect(deps.supports("opus")).resolves.toBe(true)
    await expect(deps.supports("sonnet")).resolves.toBe(false)
  })

  it("gives request preparation the state of its own session", async () => {
    await start()
    const sessionId = "11111111-1111-4111-8111-111111111111"
    vi.mocked(prepareRequest).mockRejectedValue(new NativeFailure("x", FailureCode.invalidRequest))
    const options = { provider: "claude-subscription", model: "opus", messages: [], sessionId }
    for await (const _chunk of adapter.stream(options as never)) {
      void _chunk
    }
    const deps = vi.mocked(prepareRequest).mock.calls[0]?.[1]
    expect(deps?.fastMode(sessionId)).toBe(false)
    await fastModeDeps().store.setEnabled(sessionId, true)
    expect(deps?.fastMode(sessionId)).toBe(true)
    expect(deps?.fastMode(undefined)).toBe(false)
  })

  describe("the read-only path of an image", () => {
    const ref = imageRef()

    async function imageAccess() {
      await start()
      vi.mocked(prepareRequest).mockRejectedValue(
        new NativeFailure("x", FailureCode.invalidRequest),
      )
      const options = { provider: "claude-subscription", model: "opus", messages: [] }
      for await (const _chunk of adapter.stream(options)) {
        // The failure ends the stream. Only the call to prepareRequest matters here.
      }
      const deps = vi.mocked(prepareRequest).mock.calls[0]?.[1]
      return deps?.imageAccess(ref)
    }

    function services(attachments: unknown, fs: unknown) {
      getService.mockImplementation((name: string) =>
        name === "attachments" ? attachments : name === "fs" ? fs : undefined,
      )
    }

    it("maps the host path of the normalized copy into the world tools run in", async () => {
      const imageHostPath = vi.fn(() => "/host/store/abab.png")
      const processPathFromHostPath = vi.fn(() => "/mnt/store/abab.png")
      services({ imageHostPath }, { processPathFromHostPath })
      expect(await imageAccess()).toEqual({ readonlyPath: "/mnt/store/abab.png" })
      expect(imageHostPath).toHaveBeenCalledWith(ref)
      expect(processPathFromHostPath).toHaveBeenCalledWith("/host/store/abab.png")
    })

    it.each<[string, unknown, unknown]>([
      ["no attachments service", undefined, { processPathFromHostPath: () => "/x" }],
      ["no host path", { imageHostPath: () => undefined }, { processPathFromHostPath: () => "/x" }],
      ["no fs service", { imageHostPath: () => "/host/x.png" }, undefined],
      [
        "a host path the fs cannot map",
        { imageHostPath: () => "/host/x.png" },
        { processPathFromHostPath: () => undefined },
      ],
    ])("gives no path for %s", async (_name, attachments, fs) => {
      services(attachments, fs)
      expect(await imageAccess()).toBeUndefined()
    })
  })

  it("resolves the optional attachments service for each request", async () => {
    await start()
    const attachments = { readImageRequest: vi.fn() }
    getService.mockReturnValue(attachments)
    vi.mocked(prepareRequest).mockRejectedValue(new NativeFailure("x", FailureCode.invalidRequest))
    const options = { provider: "claude-subscription", model: "opus", messages: [] }
    for await (const _chunk of adapter.stream(options)) {
      // The failure ends the stream. Only the call to prepareRequest matters here.
    }
    const deps = vi.mocked(prepareRequest).mock.calls[0]?.[1]
    expect(deps?.attachments()).toBe(attachments)
    expect(getService).toHaveBeenCalledWith("attachments")
  })
})
