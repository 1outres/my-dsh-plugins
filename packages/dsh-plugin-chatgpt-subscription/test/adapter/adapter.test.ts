import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { LlmError, type LlmModelInfo, type LlmResolvedModelInfo } from "@deepseek-ai/dsh-llm"
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type ProviderStreams,
} from "@earendil-works/pi-ai"
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy"
import { describe, expect, it, vi } from "vitest"
import {
  type CredentialState,
  SubscriptionAdapter,
  type SubscriptionAdapterPorts,
} from "../../src/adapter/adapter"
import { USAGE_LIMIT_CODE } from "../../src/adapter/failure-mapping"
import { modelSummary, resolvedModelInfo } from "../../src/adapter/model-info"
import { PI_AUTH_CONTEXT, PI_CREDENTIAL_STORE } from "../../src/adapter/pi-auth"
import { createPiModels, createPiProvider } from "../../src/adapter/pi-models"
import { createProfile } from "../../src/adapter/profile"
import { INVALID_GRANT_MESSAGE, MISSING_SIGN_IN_MESSAGE, PROVIDER_ID } from "../../src/contract"
import type { StoredModel } from "../../src/models/schema"

const STORED: StoredModel = {
  id: "gpt-6.3-astra",
  name: "GPT-6.3-Astra",
  contextWindow: 272_000,
  input: ["text", "image"],
  reasoning: true,
  thinkingLevelMap: {
    off: null,
    minimal: null,
    low: "low",
    medium: "medium",
    high: "high",
    xhigh: "xhigh",
    max: "max",
  },
  defaultEffort: "medium",
  supportsFastMode: true,
}

function stored(id: string, contextWindow = 1000): StoredModel {
  return {
    id,
    name: id,
    contextWindow,
    input: ["text"],
    reasoning: false,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function portsFor(
  model: StoredModel,
  credential: () => Promise<CredentialState> = async () => "valid",
) {
  const info = resolvedModelInfo(model)
  return {
    listModels: vi.fn(async (): Promise<LlmModelInfo[]> => [modelSummary(model)]),
    resolveModel: vi.fn((_provider: string, id: string): LlmResolvedModelInfo => {
      if (id !== model.id) {
        throw new LlmError(`ChatGPT Subscription has no model "${id}"`, "UNKNOWN_MODEL")
      }
      return info
    }),
    credentialState: vi.fn(credential),
  }
}

function missingPorts(credential: () => Promise<CredentialState>) {
  return {
    listModels: vi.fn(async (): Promise<LlmModelInfo[]> => []),
    resolveModel: vi.fn((): LlmResolvedModelInfo => {
      throw new LlmError('ChatGPT Subscription has no model "missing"', "UNKNOWN_MODEL")
    }),
    credentialState: vi.fn(credential),
  }
}

function adapterWith(
  options: {
    models?: StoredModel[]
    ports?: SubscriptionAdapterPorts
    profile?: ReturnType<typeof createProfile>
    profiles?: () => ReadonlyMap<string, ReturnType<typeof createProfile>>
    resolveApiKey?: () => Promise<string>
  } = {},
) {
  const models = options.models ?? [STORED]
  const profile = options.profile ?? createProfile(models)
  const adapterPorts = options.ports ?? portsFor(models[0] ?? STORED)
  const profiles = options.profiles ?? (() => new Map([[PROVIDER_ID, profile]]))
  const adapter = new SubscriptionAdapter(adapterPorts, {
    profiles,
    resolveApiKey: options.resolveApiKey ?? (async () => "token"),
    auth: { credentials: PI_CREDENTIAL_STORE, authContext: PI_AUTH_CONTEXT },
  })
  return { adapter, adapterPorts, profile }
}

function errorStream(message: string) {
  const stream = createAssistantMessageEventStream()
  const assistant: AssistantMessage = {
    role: "assistant",
    content: [],
    api: "openai-responses",
    provider: PROVIDER_ID,
    model: STORED.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage: message,
    timestamp: 0,
  }
  stream.push({ type: "error", reason: "error", error: assistant })
  stream.end(assistant)
  return stream
}

async function startServer(handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (address === null || typeof address === "string") throw new Error("missing address")
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

function serverAdapter(
  baseUrl: string,
  options: { fastMode?: (sessionId: string) => boolean } = {},
) {
  const models = createPiModels([STORED]).map((model) => ({ ...model, baseUrl }))
  const fastModeAccess =
    options.fastMode === undefined
      ? undefined
      : {
          enabled: options.fastMode,
          supports: (modelId: string) => modelId === STORED.id && STORED.supportsFastMode === true,
        }
  const provider = createPiProvider(models, openAIResponsesApi(), fastModeAccess)
  const profile = { ...createProfile([STORED], options.fastMode), piProvider: provider }
  return new SubscriptionAdapter(portsFor(STORED), {
    profiles: () => new Map([[PROVIDER_ID, profile]]),
    resolveApiKey: async () => "access-token",
    auth: { credentials: PI_CREDENTIAL_STORE, authContext: PI_AUTH_CONTEXT },
  })
}

async function collect(adapter: SubscriptionAdapter) {
  const chunks = []
  for await (const chunk of adapter.stream({
    provider: PROVIDER_ID,
    model: STORED.id,
    messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
  })) {
    chunks.push(chunk)
  }
  return chunks
}

const SUBSCRIPTION_CODE = "subscription_sharing_usage_limit_exceeded"
const SSE_CREATED =
  'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n'

function codeCount(message: string): number {
  return message.split(SUBSCRIPTION_CODE).length - 1
}

async function streamFailure(
  events: readonly string[],
  wrapped = true,
): Promise<{ code: string; message: string }> {
  const server = await startServer((request, response) => {
    request.resume()
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    })
    response.write(SSE_CREATED)
    for (const event of events) response.write(event)
    response.end()
  })
  try {
    const adapter = wrapped ? serverAdapter(server.url) : plainServerAdapter(server.url)
    const chunks = await collect(adapter)
    const finish = chunks.find((chunk) => chunk.type === "finish")
    if (finish?.type === "finish" && finish.reason.kind === "error") {
      return finish.reason.failure
    }
    throw new Error("missing failure")
  } finally {
    await server.close()
  }
}

function plainServerAdapter(baseUrl: string) {
  const models = createPiModels([STORED]).map((model) => ({ ...model, baseUrl }))
  const api = openAIResponsesApi()
  const provider = createPiProvider(models, api)
  const plain = {
    ...provider,
    stream: (
      model: Parameters<typeof provider.stream>[0],
      context: Parameters<typeof provider.stream>[1],
      options: Parameters<typeof provider.stream>[2],
    ) => api.stream(model, context, options),
    streamSimple: (
      model: Parameters<typeof provider.streamSimple>[0],
      context: Parameters<typeof provider.streamSimple>[1],
      options: Parameters<typeof provider.streamSimple>[2],
    ) => api.streamSimple(model, context, options),
  }
  const profile = { ...createProfile([STORED]), piProvider: plain }
  return new SubscriptionAdapter(portsFor(STORED), {
    profiles: () => new Map([[PROVIDER_ID, profile]]),
    resolveApiKey: async () => "access-token",
    auth: { credentials: PI_CREDENTIAL_STORE, authContext: PI_AUTH_CONTEXT },
  })
}

const SSE_ERROR_SHAPES = [
  {
    name: "flat error event",
    event: `event: error\ndata: {"type":"error","code":"${SUBSCRIPTION_CODE}","message":"limit reached"}\n\n`,
    losesCode: true,
  },
  {
    name: "nested error under a type error event",
    event: `event: error\ndata: {"type":"error","error":{"code":"${SUBSCRIPTION_CODE}","message":"limit reached"}}\n\n`,
    losesCode: true,
  },
  {
    name: "nested error without a type",
    event: `event: error\ndata: {"error":{"code":"${SUBSCRIPTION_CODE}","message":"limit reached"}}\n\n`,
    losesCode: true,
  },
  {
    name: "response failed",
    event: `event: response.failed\ndata: {"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"code":"${SUBSCRIPTION_CODE}","message":"limit reached"}}}\n\n`,
    losesCode: false,
  },
  {
    name: "top-level error without an event name",
    event: `data: {"type":"error","code":"${SUBSCRIPTION_CODE}","message":"limit reached"}\n\n`,
    losesCode: false,
  },
  {
    name: "nested error without an event name",
    event: `data: {"error":{"code":"${SUBSCRIPTION_CODE}","message":"limit reached"}}\n\n`,
    losesCode: true,
  },
] as const

describe("subscription adapter", () => {
  it("builds one profile with the default retry policy and no usage-limit retry", () => {
    const profile = createProfile([STORED])
    expect(profile.provider).toBe(PROVIDER_ID)
    expect(profile.displayName).toBe("ChatGPT Subscription")
    expect(profile.retryPolicy.mode).toBe("normal")
    if (profile.retryPolicy.mode === "normal") {
      expect(profile.retryPolicy.retryableCodes).toEqual([
        "EMPTY_RESPONSE",
        "INVALID_TOOL_ARGUMENTS",
        "RATE_LIMIT",
        "SERVER",
        "TIMEOUT",
        "TRANSPORT",
      ])
      expect(profile.retryPolicy.retryableCodes).not.toContain(USAGE_LIMIT_CODE)
    }
    expect(profile.piProvider?.getModels().map((model) => model.id)).toEqual([STORED.id])
  })

  it("delegates listModels and resolveModel to the subscription catalog", async () => {
    const { adapter, adapterPorts } = adapterWith()
    expect(await adapter.listModels(PROVIDER_ID)).toEqual([
      {
        provider: PROVIDER_ID,
        id: STORED.id,
        name: STORED.name,
        inputModalities: ["text", "image"],
      },
    ])
    expect(await adapter.resolveModel(PROVIDER_ID, STORED.id)).toEqual(resolvedModelInfo(STORED))
    expect(adapterPorts.resolveModel).toHaveBeenCalledWith(PROVIDER_ID, STORED.id)
  })

  it("reports the catalog default effort from prepareCall", async () => {
    const { adapter } = adapterWith()
    const prepared = await adapter.prepareCall(PROVIDER_ID, STORED.id)
    expect(prepared.model.reasoning?.defaultEffort).toBe("medium")
  })

  it("fails resolveModel, prepareCall and stream with MISSING_CREDENTIAL when signed out", async () => {
    const { adapter } = adapterWith({
      models: [],
      ports: missingPorts(async () => "missing"),
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toThrow(/Settings/u)
    await expect(adapter.prepareCall(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
    const iterable = adapter.stream({ provider: PROVIDER_ID, model: "missing", messages: [] })
    await expect(iterable[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
  })

  it("fails resolveModel, prepareCall and stream with UNKNOWN_MODEL when signed in", async () => {
    const { adapter } = adapterWith({
      models: [],
      ports: missingPorts(async () => "valid"),
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "UNKNOWN_MODEL",
    })
    await expect(adapter.prepareCall(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "UNKNOWN_MODEL",
    })
    const iterable = adapter.stream({ provider: PROVIDER_ID, model: "missing", messages: [] })
    await expect(iterable[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: "UNKNOWN_MODEL",
    })
  })

  it("fails with INVALID_CREDENTIAL for an invalid stored sign-in", async () => {
    const { adapter } = adapterWith({
      models: [],
      ports: missingPorts(async () => "invalid"),
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "INVALID_CREDENTIAL",
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toThrow(
      INVALID_GRANT_MESSAGE,
    )
  })

  it("fails with SERVER when the saved sign-in cannot be read", async () => {
    const { adapter } = adapterWith({
      models: [],
      ports: missingPorts(async () => "unavailable"),
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toMatchObject({
      code: "SERVER",
    })
    await expect(adapter.resolveModel(PROVIDER_ID, "missing")).rejects.toThrow(
      /read the saved ChatGPT sign-in/u,
    )
  })

  it("captures model metadata and stream from one snapshot before awaiting", async () => {
    const modelA = stored("gpt-a", 1000)
    const modelB = stored("gpt-b", 2000)
    let current = modelA
    const gate = deferred<CredentialState>()
    const profile = createProfile([modelA])
    const profilesGetter = vi.fn(() => new Map([[PROVIDER_ID, profile]]))
    const ports = {
      listModels: vi.fn(async (): Promise<LlmModelInfo[]> => []),
      resolveModel: vi.fn((): LlmResolvedModelInfo => resolvedModelInfo(current)),
      credentialState: vi.fn(() => gate.promise),
    }
    const adapter = new SubscriptionAdapter(ports, {
      profiles: profilesGetter,
      resolveApiKey: async () => "token",
      auth: { credentials: PI_CREDENTIAL_STORE, authContext: PI_AUTH_CONTEXT },
    })
    const preparing = adapter.prepareCall(PROVIDER_ID, modelA.id)
    expect(profilesGetter).toHaveBeenCalledTimes(1)
    expect(ports.resolveModel).toHaveBeenCalledTimes(1)
    current = modelB
    gate.resolve("valid")
    const prepared = await preparing
    expect(prepared.model.context?.contextWindow).toBe(1000)
    expect(profilesGetter).toHaveBeenCalledTimes(1)
  })

  it("maps subscription failures in the stream and strips temperature", async () => {
    const streamSimple = vi.fn(
      (
        _model: Parameters<ProviderStreams["streamSimple"]>[0],
        _context: Parameters<ProviderStreams["streamSimple"]>[1],
        _options: Parameters<ProviderStreams["streamSimple"]>[2],
      ) => errorStream("chatgpt-subscription API error (403): chatpass_v2_scope_not_authorized"),
    )
    const api: ProviderStreams = {
      stream: vi.fn(() => errorStream("unused")),
      streamSimple,
    }
    const profile = {
      ...createProfile([STORED]),
      piProvider: createPiProvider(createPiModels([STORED]), api),
    }
    const { adapter } = adapterWith({ profile })
    const chunks = []
    for await (const chunk of adapter.stream({
      provider: PROVIDER_ID,
      model: STORED.id,
      messages: [],
      temperature: 0.7,
      maxTokens: 500,
    })) {
      chunks.push(chunk)
    }
    const finish = chunks.find((chunk) => chunk.type === "finish")
    expect(finish).toMatchObject({
      type: "finish",
      reason: { kind: "error", failure: { code: "INVALID_REQUEST" } },
    })
    const options = streamSimple.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    expect(options).toBeDefined()
    expect(options?.temperature).toBeUndefined()
    expect(options?.maxTokens).toBe(500)
  })

  it("announces the end of an answer for stream and prepareCall", async () => {
    const onAnswerEnded = vi.fn()
    const api: ProviderStreams = {
      stream: vi.fn(() => errorStream("unused")),
      streamSimple: vi.fn(() => errorStream("unused")),
    }
    const profile = {
      ...createProfile([STORED]),
      piProvider: createPiProvider(createPiModels([STORED]), api),
    }
    const ports = { ...portsFor(STORED), onAnswerEnded }
    const { adapter } = adapterWith({ profile, ports })
    const request = { provider: PROVIDER_ID, model: STORED.id, messages: [] }
    for await (const _chunk of adapter.stream(request)) {
    }
    expect(onAnswerEnded).toHaveBeenCalledTimes(1)
    const prepared = await adapter.prepareCall(PROVIDER_ID, STORED.id)
    for await (const _chunk of prepared.stream(request)) {
    }
    expect(onAnswerEnded).toHaveBeenCalledTimes(2)
  })

  it("maps an HTTP error body through the real pi-ai adapter", async () => {
    let authorization: string | undefined
    const server = await startServer((request, response) => {
      authorization = request.headers.authorization
      request.resume()
      response.writeHead(429, { "content-type": "application/json" })
      response.end(
        JSON.stringify({
          error: {
            code: "subscription_sharing_usage_limit_exceeded",
            message: "limit reached",
          },
        }),
      )
    })
    try {
      const chunks = await collect(serverAdapter(server.url))
      const finish = chunks.find((chunk) => chunk.type === "finish")
      expect(finish).toMatchObject({
        type: "finish",
        reason: { kind: "error", failure: { code: USAGE_LIMIT_CODE } },
      })
      if (finish?.type === "finish" && finish.reason.kind === "error") {
        expect(finish.reason.failure.message).toContain("https://chatgpt.com/settings/usage")
        expect(codeCount(finish.reason.failure.message)).toBe(1)
      }
      expect(authorization).toBe("Bearer access-token")
    } finally {
      await server.close()
    }
  })

  it.each(SSE_ERROR_SHAPES)(
    "loses the subscription code for $name without the subscription fetch",
    async ({ event, losesCode }) => {
      const failure = await streamFailure([event], false)
      expect(codeCount(failure.message)).toBe(losesCode ? 0 : 1)
    },
  )

  it.each(SSE_ERROR_SHAPES)(
    "keeps the subscription code once for $name with the subscription fetch",
    async ({ event }) => {
      const failure = await streamFailure([event])
      expect(failure.code).toBe(USAGE_LIMIT_CODE)
      expect(codeCount(failure.message)).toBe(1)
      expect(failure.message).toContain("https://chatgpt.com/settings/usage")
    },
  )

  it("fails with MISSING_CREDENTIAL from the API key path when signed out", async () => {
    const { adapter } = adapterWith({
      resolveApiKey: async () => {
        throw new LlmError(MISSING_SIGN_IN_MESSAGE, "MISSING_CREDENTIAL")
      },
    })
    const iterable = adapter.stream({ provider: PROVIDER_ID, model: STORED.id, messages: [] })
    await expect(iterable[Symbol.asyncIterator]().next()).rejects.toMatchObject({
      code: "MISSING_CREDENTIAL",
    })
  })

  it("sends the priority tier only for a fast-mode session and supported model", async () => {
    const bodies: string[] = []
    const server = await startServer((request, response) => {
      let body = ""
      request.setEncoding("utf8")
      request.on("data", (chunk: string) => {
        body += chunk
      })
      request.on("end", () => {
        bodies.push(body)
        response.writeHead(429, { "content-type": "application/json" })
        response.end(
          JSON.stringify({
            error: {
              code: "subscription_sharing_usage_limit_exceeded",
              message: "stop",
            },
          }),
        )
      })
    })
    try {
      const baseline = serverAdapter(server.url)
      const off = serverAdapter(server.url, { fastMode: () => false })
      const on = serverAdapter(server.url, { fastMode: (sessionId) => sessionId === "s1" })
      const request = (sessionId?: string, purpose?: string) => {
        return {
          provider: PROVIDER_ID,
          model: STORED.id,
          messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(purpose === undefined ? {} : { purpose }),
        } as never
      }
      for (const adapter of [baseline, off, on]) {
        for await (const _chunk of adapter.stream(request("s1"))) {
        }
      }
      expect(JSON.parse(bodies[0] ?? "")).not.toHaveProperty("service_tier")
      expect(bodies[1]).toBe(bodies[0])
      expect(JSON.parse(bodies[2] ?? "")).toMatchObject({ service_tier: "priority" })
      for await (const _chunk of on.stream(request("s2"))) {
      }
      expect(JSON.parse(bodies[3] ?? "")).not.toHaveProperty("service_tier")
      for await (const _chunk of on.stream(request())) {
      }
      expect(JSON.parse(bodies[4] ?? "")).not.toHaveProperty("service_tier")
      for await (const _chunk of on.stream(request("s1", "session-title"))) {
      }
      expect(JSON.parse(bodies[5] ?? "")).toMatchObject({ service_tier: "priority" })
    } finally {
      await server.close()
    }
  })
})
