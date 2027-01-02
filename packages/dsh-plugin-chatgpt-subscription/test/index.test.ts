import type { LlmAdapter, LlmConfigurableProvider } from "@deepseek-ai/dsh-llm"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PROVIDER_ID } from "../src/contract"
import { ACCOUNT_KEY } from "../src/credentials/grant"
import { FAST_MODE_DOMAIN } from "../src/fast-mode/domain"
import { STATE_DOMAIN } from "../src/store/domain"

const serviceMock = vi.hoisted(() => {
  const instances: { ctx: unknown; deps: Record<string, unknown> }[] = []
  class ChatGPTSubscriptionService {
    readonly deps: Record<string, unknown>
    constructor(ctx: unknown, deps: Record<string, unknown>) {
      this.deps = deps
      instances.push({ ctx, deps })
    }
  }
  return { instances, ChatGPTSubscriptionService }
})

const loopbackMock = vi.hoisted(() => {
  const handles: { port: number; listening: boolean; close: ReturnType<typeof vi.fn> }[] = []
  const callbacks: ((url: string) => Promise<boolean> | boolean)[] = []
  const startLoopback = vi.fn(
    async (options: { onCallback: (url: string) => Promise<boolean> | boolean }) => {
      callbacks.push(options.onCallback)
      const close = vi.fn(async () => {})
      const handle = { port: 1455, listening: true, close }
      handles.push(handle)
      return handle
    },
  )
  return { handles, callbacks, startLoopback }
})

const idTokenMock = vi.hoisted(() => ({
  verify: vi.fn(async () => ({
    sub: "subject-1",
    email: "user@example.com",
    iss: "https://auth.openai.com",
    aud: ["oaiapp_issued"],
    exp: 9_999_999_999,
    iat: 1,
    nonce: "nonce-1",
  })),
}))

const fastModeMock = vi.hoisted(() => {
  const instances: { deps: Record<string, unknown> }[] = []
  class ChatGPTSubscriptionFastModeService {
    readonly deps: Record<string, unknown>
    constructor(_ctx: unknown, deps: Record<string, unknown>) {
      this.deps = deps
      instances.push({ deps })
    }
  }
  return { instances, ChatGPTSubscriptionFastModeService }
})

const accountServiceMock = vi.hoisted(() => {
  const instances: { deps: Record<string, unknown> }[] = []
  class ChatGPTSubscriptionAccountService {
    readonly deps: Record<string, unknown>
    readonly answerEnded = vi.fn()
    readonly accountChanged = vi.fn(async () => {})
    constructor(_ctx: unknown, deps: Record<string, unknown>) {
      this.deps = deps
      instances.push({ deps })
    }
  }
  return { instances, ChatGPTSubscriptionAccountService }
})

vi.mock("../src/remote/service", () => ({
  ChatGPTSubscriptionService: serviceMock.ChatGPTSubscriptionService,
}))

vi.mock("../src/account/service", () => ({
  ChatGPTSubscriptionAccountService: accountServiceMock.ChatGPTSubscriptionAccountService,
}))

vi.mock("../src/fast-mode/service", () => ({
  ChatGPTSubscriptionFastModeService: fastModeMock.ChatGPTSubscriptionFastModeService,
}))

vi.mock("../src/oauth/loopback", () => ({
  startLoopback: loopbackMock.startLoopback,
}))

vi.mock("../src/oauth/id-token", () => ({
  createIdTokenVerifier: vi.fn(() => ({ verify: idTokenMock.verify })),
}))

import { apply, inject, name } from "../src/index"

interface FakeContext {
  [key: string]: unknown
}

function setup(
  options: {
    record?: unknown
    catalog?: unknown
    fetchModels?: () => Response | Promise<Response>
    fetchHandler?: (input: string) => Response | undefined
    fiber?: unknown
  } = {},
) {
  let record = options.record
  const rows = new Map<string, unknown>()
  if (options.catalog !== undefined) rows.set("catalog", options.catalog)
  const table = {
    get: (key: string) => rows.get(key),
    put: async (key: string, value: unknown) => {
      rows.set(key, value)
    },
    delete: async (key: string) => rows.delete(key),
  }
  const domainClose = vi.fn(async () => {})
  const opened: unknown[] = []
  let routes: string[] = []
  let adapter: LlmAdapter | undefined
  const directory: { entries: readonly LlmConfigurableProvider[] } = { entries: [] }
  const effects: (() => unknown)[] = []
  const emit = vi.fn()
  const warn = vi.fn()
  const credentials = {
    readRecord: vi.fn(async (key: string) => (key === ACCOUNT_KEY ? record : undefined)),
    modifyRecord: vi.fn(async (key: string, mutate: (current: unknown) => Promise<unknown>) => {
      if (key !== ACCOUNT_KEY) return undefined
      const next = await mutate(record)
      if (next !== undefined) record = next
      return record
    }),
    deleteRecord: vi.fn(async (key: string) => {
      if (key === ACCOUNT_KEY) record = undefined
    }),
    listRecords: vi.fn(async () => []),
  }
  const ctx: FakeContext = {
    llm: {
      registerAdapter: (providers: string[], registered: LlmAdapter) => {
        routes = providers
        adapter = registered
        return Object.assign(() => {}, { replace: vi.fn() })
      },
      registerConfigurableProviders: (entries: readonly LlmConfigurableProvider[]) => {
        directory.entries = entries
        return Object.assign(() => {}, { replace: vi.fn() })
      },
    },
    credentials,
    storageDomain: {
      open: async (spec: unknown) => {
        opened.push(spec)
        return { table: () => table, close: domainClose }
      },
    },
    get: vi.fn(() => undefined),
    emit,
    logger: { warn },
    effect: (run: () => (() => unknown) | undefined) => {
      const dispose = run()
      if (typeof dispose === "function") effects.push(dispose)
    },
    fiber: options.fiber ?? { entry: { options: { id: "chatgpt-subscription-row" } } },
  }
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const handled = options.fetchHandler?.(String(input))
    if (handled !== undefined) return handled
    if (options.fetchModels !== undefined && String(input).endsWith("/models")) {
      return options.fetchModels()
    }
    throw new Error(`unexpected request ${String(input)}`)
  })
  vi.stubGlobal("fetch", fetch)
  return {
    ctx,
    domainClose,
    opened,
    routes: () => routes,
    adapter: () => adapter,
    directory,
    effects,
    emit,
    warn,
    credentials,
    rows,
    setRecord: (value: unknown) => {
      record = value
    },
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function grantRecord() {
  return {
    kind: "grant",
    payload: {
      accessToken: "access",
      refreshToken: "refresh",
      clientId: "oaiapp_1",
      subject: "subject-1",
      email: "user@example.com",
      expiresAt: Date.now() + 3_600_000,
      scopes: ["openid", "chatgpt.tokens.use.direct"],
    },
  }
}

const OLD_CATALOG = {
  models: [
    {
      id: "gpt-old",
      name: "GPT Old",
      contextWindow: 1000,
      input: ["text"],
      reasoning: false,
    },
  ],
  hidden: [],
  updatedAt: Date.now(),
}

afterEach(() => {
  vi.unstubAllGlobals()
  serviceMock.instances.length = 0
  accountServiceMock.instances.length = 0
  fastModeMock.instances.length = 0
  loopbackMock.handles.length = 0
  loopbackMock.callbacks.length = 0
  loopbackMock.startLoopback.mockClear()
  idTokenMock.verify.mockClear()
})

describe("plugin entry", () => {
  it("needs the llm, credentials and storage domain services", () => {
    expect(name).toBe(PROVIDER_ID)
    expect(inject).toEqual(["llm", "credentials", "storageDomain"])
  })

  it("provides the account email service", async () => {
    const harness = setup({ record: grantRecord() })
    await apply(harness.ctx as never)
    expect(accountServiceMock.instances).toHaveLength(1)
    const deps = accountServiceMock.instances[0]?.deps as {
      email: () => Promise<string | null>
    }
    await expect(deps.email()).resolves.toBe("user@example.com")
    harness.setRecord(undefined)
    await expect(deps.email()).resolves.toBeNull()
  })

  it("registers the adapter and the configurable provider directory entry", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(harness.opened[0]).toBe(STATE_DOMAIN)
    expect(harness.opened[1]).toBe(FAST_MODE_DOMAIN)
    expect(harness.routes()).toEqual([PROVIDER_ID])
    expect(harness.adapter()?.providerInfo(PROVIDER_ID)).toEqual({
      id: PROVIDER_ID,
      name: "ChatGPT Subscription",
    })
    expect(harness.directory.entries).toEqual([
      {
        provider: PROVIDER_ID,
        displayName: "ChatGPT Subscription",
        settingsNs: "chatgpt-subscription-row",
        settingsPath: [],
      },
    ])
    expect(serviceMock.instances).toHaveLength(1)
    const deps = serviceMock.instances[0]?.deps ?? {}
    expect(Object.keys(deps).sort()).toEqual(["account", "catalog", "flow", "store"])
  })

  it("registers the fast mode service with catalog model support", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(fastModeMock.instances).toHaveLength(1)
    const deps = fastModeMock.instances[0]?.deps as {
      supports(model: string): Promise<boolean>
    }
    expect(await deps.supports("gpt-test")).toBe(false)
  })

  it("offers no models while signed out", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([])
  })

  it("refreshes a stale catalog when models are listed", async () => {
    const harness = setup({
      record: {
        kind: "grant",
        payload: {
          accessToken: "access",
          refreshToken: "refresh",
          clientId: "oaiapp_1",
          subject: "subject-1",
          email: "user@example.com",
          expiresAt: Date.now() + 3_600_000,
          scopes: ["openid", "chatgpt.tokens.use.direct"],
        },
      },
      fetchModels: () =>
        new Response(
          JSON.stringify({
            models: [
              {
                slug: "gpt-listed",
                display_name: "GPT Listed",
                visibility: "list",
                context_window: 64_000,
                input_modalities: ["text"],
                supported_reasoning_levels: [{ effort: "low" }],
                default_reasoning_level: "low",
                service_tiers: [{ id: "priority" }],
              },
            ],
          }),
          { status: 200 },
        ),
    })
    await apply(harness.ctx as never)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: "gpt-listed",
        name: "GPT Listed",
        inputModalities: ["text"],
      },
    ])
    expect(harness.emit).toHaveBeenCalledWith("llm/models-updated", PROVIDER_ID)
    const fastModeDeps = fastModeMock.instances[0]?.deps as {
      supports(model: string): Promise<boolean>
    }
    expect(await fastModeDeps.supports("gpt-listed")).toBe(true)
  })

  it("returns an old stored catalog at once and refreshes it in the background", async () => {
    const gate = deferred<Response>()
    const fetchModels = vi.fn(() => gate.promise)
    const harness = setup({
      record: grantRecord(),
      catalog: OLD_CATALOG,
      fetchModels,
    })
    await apply(harness.ctx as never)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: "gpt-old",
        name: "GPT Old",
        inputModalities: ["text"],
      },
    ])
    await vi.waitFor(() => expect(fetchModels).toHaveBeenCalledTimes(1))
    gate.resolve(
      new Response(
        JSON.stringify({
          models: [
            {
              slug: "gpt-old",
              display_name: "GPT Old",
              visibility: "list",
              context_window: 1000,
              input_modalities: ["text"],
              supported_reasoning_levels: [],
              service_tiers: [{ id: "priority" }],
            },
          ],
        }),
        { status: 200 },
      ),
    )
    await vi.waitFor(() =>
      expect(harness.emit).toHaveBeenCalledWith("llm/models-updated", PROVIDER_ID),
    )
    const fastModeDeps = fastModeMock.instances[0]?.deps as {
      supports(model: string): Promise<boolean>
    }
    expect(await fastModeDeps.supports("gpt-old")).toBe(true)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: "gpt-old",
        name: "GPT Old",
        inputModalities: ["text"],
      },
    ])
  })

  it("sets modelsError when the background refresh fails", async () => {
    const harness = setup({
      record: grantRecord(),
      catalog: OLD_CATALOG,
      fetchModels: async () => new Response("bad", { status: 500 }),
    })
    await apply(harness.ctx as never)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: "gpt-old",
        name: "GPT Old",
        inputModalities: ["text"],
      },
    ])
    const catalog = serviceMock.instances[0]?.deps.catalog as {
      error(): string | null
    }
    await vi.waitFor(() => expect(catalog.error()).toBe("models-refresh-failed"))
    expect(harness.emit).not.toHaveBeenCalled()
  })

  it("refreshes models, emits the update event and serves the new catalog", async () => {
    const harness = setup({
      record: {
        kind: "grant",
        payload: {
          accessToken: "access",
          refreshToken: "refresh",
          clientId: "oaiapp_1",
          subject: "subject-1",
          email: "user@example.com",
          expiresAt: Date.now() + 3_600_000,
          scopes: ["openid", "chatgpt.tokens.use.direct"],
        },
      },
      fetchModels: () =>
        new Response(
          JSON.stringify({
            models: [
              {
                slug: "gpt-test",
                display_name: "GPT Test",
                visibility: "list",
                context_window: 100_000,
                input_modalities: ["text", "image", "audio"],
                supported_reasoning_levels: [{ effort: "low" }],
                default_reasoning_level: "low",
              },
            ],
          }),
          { status: 200 },
        ),
    })
    await apply(harness.ctx as never)
    const catalog = serviceMock.instances[0]?.deps.catalog as {
      refresh(force: boolean): Promise<void>
    }
    await catalog.refresh(true)
    expect(harness.emit).toHaveBeenCalledWith("llm/models-updated", PROVIDER_ID)
    expect(await harness.adapter()?.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: "gpt-test",
        name: "GPT Test",
        inputModalities: ["text", "image"],
      },
    ])
    const info = await harness.adapter()?.resolveModel(PROVIDER_ID, "gpt-test")
    expect(info?.context?.contextWindow).toBe(100_000)
    expect(info?.reasoning?.defaultEffort).toBe("low")
  })

  it("closes the domain and the sign-in listener when the plugin stops", async () => {
    const harness = setup()
    await apply(harness.ctx as never)
    expect(harness.effects).toHaveLength(1)
    const deps = serviceMock.instances[0]?.deps as {
      flow: { start(account: "new"): Promise<unknown> }
    }
    await deps.flow.start("new")
    expect(loopbackMock.handles).toHaveLength(1)
    const listenerClose = loopbackMock.handles[0]?.close
    expect(listenerClose).toBeDefined()
    expect(listenerClose).not.toHaveBeenCalled()
    for (const dispose of harness.effects) await dispose()
    expect(harness.domainClose).toHaveBeenCalled()
    expect(listenerClose).toHaveBeenCalled()
    const listenerOrder = listenerClose?.mock.invocationCallOrder[0] ?? 0
    const domainOrder = harness.domainClose.mock.invocationCallOrder[0] ?? 0
    expect(listenerOrder).toBeGreaterThan(0)
    expect(listenerOrder).toBeLessThan(domainOrder)
  })

  it("refreshes models after a listener sign-in completes", async () => {
    const harness = setup({
      fetchHandler: (input) => {
        if (input.endsWith("/oauth/token")) {
          return new Response(
            JSON.stringify({
              access_token: "access",
              token_type: "Bearer",
              expires_in: 3600,
              scope: "openid email offline_access chatgpt.tokens.use.direct",
              id_token: "id-token",
              refresh_token: "refresh",
            }),
            { status: 200 },
          )
        }
        if (input.endsWith("/models")) {
          return new Response(
            JSON.stringify({
              models: [
                {
                  slug: "gpt-after-sign-in",
                  display_name: "GPT After Sign In",
                  visibility: "list",
                  context_window: 64_000,
                  input_modalities: ["text"],
                  supported_reasoning_levels: [{ effort: "low" }],
                  default_reasoning_level: "low",
                },
              ],
            }),
            { status: 200 },
          )
        }
        return undefined
      },
    })
    await apply(harness.ctx as never)
    const deps = serviceMock.instances[0]?.deps as {
      flow: {
        start(account: "new"): Promise<unknown>
        pending(): { authorizeUrl: string } | null
      }
      catalog: { current(): { models: { id: string }[] } | undefined }
    }
    await deps.flow.start("new")
    const pending = deps.flow.pending()
    if (pending === null) throw new Error("missing pending sign-in")
    const state = new URL(pending.authorizeUrl).searchParams.get("state")
    const success = await loopbackMock.callbacks[0]?.(
      `http://127.0.0.1:1455/auth/callback?code=code-1&state=${state ?? ""}&client_id=oaiapp_issued`,
    )
    expect(success).toBe(true)
    expect(deps.catalog.current()?.models.map((model) => model.id)).toEqual(["gpt-after-sign-in"])
    expect(harness.emit).toHaveBeenCalledWith("llm/models-updated", PROVIDER_ID)
  })

  it("refuses to start without a loader entry id", async () => {
    const harness = setup({ fiber: {} })
    await expect(apply(harness.ctx as never)).rejects.toThrow(/entry id/u)
  })
})
