import { createAssistantMessageEventStream, type ProviderStreams } from "@earendil-works/pi-ai"
import { describe, expect, it, vi } from "vitest"
import { createPiModels, createPiProvider, stripTemperature } from "../../src/adapter/pi-models"
import { DISPLAY_NAME, PROVIDER_ID, RESOURCE } from "../../src/contract"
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

function fakeApi() {
  const stream = vi.fn(
    (
      _model: Parameters<ProviderStreams["stream"]>[0],
      _context: Parameters<ProviderStreams["stream"]>[1],
      _options: Parameters<ProviderStreams["stream"]>[2],
    ) => createAssistantMessageEventStream(),
  )
  const streamSimple = vi.fn(
    (
      _model: Parameters<ProviderStreams["streamSimple"]>[0],
      _context: Parameters<ProviderStreams["streamSimple"]>[1],
      _options: Parameters<ProviderStreams["streamSimple"]>[2],
    ) => createAssistantMessageEventStream(),
  )
  const api: ProviderStreams = { stream, streamSimple }
  return { api, stream, streamSimple }
}

describe("pi models", () => {
  it("builds a subscription model with the verified compatibility flags", () => {
    const [model] = createPiModels([STORED])
    expect(model).toMatchObject({
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      api: "openai-responses",
      provider: PROVIDER_ID,
      type: "chat",
      baseUrl: RESOURCE,
      reasoning: true,
      input: ["text", "image"],
      contextWindow: 272_000,
      maxTokens: 128_000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      thinkingLevelMap: STORED.thinkingLevelMap,
      compat: {
        supportsMaxOutputTokens: false,
        supportsAdditionalTools: true,
        supportsMidConvoSystemMessages: true,
        supportsStrictMode: true,
        supportsLongCacheRetention: false,
      },
    })
  })

  it("omits reasoning metadata for a non-reasoning model", () => {
    const [model] = createPiModels([{ ...STORED, reasoning: false, thinkingLevelMap: undefined }])
    expect(model?.reasoning).toBe(false)
    expect(model?.thinkingLevelMap).toBeUndefined()
  })

  it("builds a provider that strips temperature from both stream paths", async () => {
    const { api, stream, streamSimple } = fakeApi()
    const models = createPiModels([STORED])
    const model = models[0]
    if (model === undefined) throw new Error("missing model")
    const provider = createPiProvider(models, api)
    expect(provider.id).toBe(PROVIDER_ID)
    expect(provider.name).toBe(DISPLAY_NAME)
    expect(provider.getModels()).toEqual([model])

    await provider.stream(model, {} as never, { temperature: 0.7, maxTokens: 123 } as never)
    await provider.streamSimple(model, {} as never, { temperature: 0.7, maxTokens: 123 } as never)
    const streamOptions = stream.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    const simpleOptions = streamSimple.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    expect(streamOptions).toMatchObject({ maxTokens: 123 })
    expect(simpleOptions).toMatchObject({ maxTokens: 123 })
    expect(streamOptions?.temperature).toBeUndefined()
    expect(simpleOptions?.temperature).toBeUndefined()
    expect(typeof streamOptions?.fetch).toBe("function")
    expect(typeof simpleOptions?.fetch).toBe("function")
  })

  it("adds the subscription fetch when options are missing", async () => {
    const { api, streamSimple } = fakeApi()
    const models = createPiModels([STORED])
    const model = models[0]
    if (model === undefined) throw new Error("missing model")
    const provider = createPiProvider(models, api)
    await provider.streamSimple(model, {} as never, undefined)
    const options = streamSimple.mock.calls[0]?.[2] as Record<string, unknown> | undefined
    expect(options?.temperature).toBeUndefined()
    expect(typeof options?.fetch).toBe("function")
  })

  it("resolves empty pi-ai auth because the harness supplies the bearer token", async () => {
    const { api } = fakeApi()
    const models = createPiModels([STORED])
    const provider = createPiProvider(models, api)
    const resolve = provider.auth.apiKey?.resolve as unknown as () => Promise<unknown>
    await expect(resolve()).resolves.toEqual({ auth: {}, source: "ChatGPT" })
  })

  it("adds the priority tier on both stream paths only when the session and model allow it", async () => {
    for (const path of ["stream", "streamSimple"] as const) {
      const { api, stream, streamSimple } = fakeApi()
      const models = createPiModels([STORED])
      const model = models[0]
      if (model === undefined) throw new Error("missing model")
      const provider = createPiProvider(models, api, {
        enabled: (sessionId) => sessionId === "s1",
        supports: (modelId) => modelId === STORED.id,
      })
      await provider[path](model, {} as never, { sessionId: "s1" } as never)
      const captured = path === "stream" ? stream : streamSimple
      const options = captured.mock.calls[0]?.[2] as Record<string, unknown> | undefined
      expect(typeof options?.onPayload).toBe("function")
      const onPayload = options?.onPayload as (payload: unknown, model: unknown) => unknown
      await expect(onPayload({ model: "x" }, model)).resolves.toEqual({
        model: "x",
        service_tier: "priority",
      })

      await provider[path](model, {} as never, { sessionId: "s2" } as never)
      const offOptions = captured.mock.calls[1]?.[2] as Record<string, unknown> | undefined
      expect(offOptions?.onPayload).toBeUndefined()

      await provider[path](
        model,
        {} as never,
        {
          sessionId: "s1",
          onPayload: async (payload: unknown) => ({ ...(payload as object), existing: true }),
        } as never,
      )
      const chainedOptions = captured.mock.calls[2]?.[2] as Record<string, unknown> | undefined
      const chained = chainedOptions?.onPayload as (payload: unknown, model: unknown) => unknown
      await expect(chained({ model: "x" }, model)).resolves.toEqual({
        model: "x",
        existing: true,
        service_tier: "priority",
      })
    }
  })

  it("never adds the priority tier without a session id or model support", async () => {
    const { api, stream } = fakeApi()
    const models = createPiModels([STORED])
    const model = models[0]
    if (model === undefined) throw new Error("missing model")
    const provider = createPiProvider(models, api, {
      enabled: () => true,
      supports: () => false,
    })
    await provider.stream(model, {} as never, { sessionId: "s1" } as never)
    expect(
      (stream.mock.calls[0]?.[2] as Record<string, unknown> | undefined)?.onPayload,
    ).toBeUndefined()
    await provider.stream(model, {} as never, {} as never)
    expect(
      (stream.mock.calls[1]?.[2] as Record<string, unknown> | undefined)?.onPayload,
    ).toBeUndefined()
  })

  it("removes only temperature from an options object", () => {
    expect(stripTemperature({ temperature: 1, maxTokens: 2, apiKey: "x" })).toEqual({
      maxTokens: 2,
      apiKey: "x",
    })
    expect(stripTemperature(undefined)).toBeUndefined()
  })
})
