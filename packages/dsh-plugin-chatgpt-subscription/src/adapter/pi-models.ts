import type { Model, Provider, ProviderStreams, StreamOptions } from "@earendil-works/pi-ai"
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy"
import { DISPLAY_NAME, PROVIDER_ID, RESOURCE } from "../contract"
import type { StoredModel } from "../models/schema"
import { subscriptionFetch } from "./sse-errors"

const MAX_OUTPUT_TOKENS = 128_000

export interface FastModeAccess {
  readonly enabled: (sessionId: string) => boolean
  readonly supports: (modelId: string) => boolean
}

export function stripTemperature<T extends object>(options: T | undefined): T | undefined {
  if (options === undefined) return undefined
  const { temperature: _temperature, ...rest } = options as T & { temperature?: unknown }
  return rest as T
}

function withSubscriptionFetch<T extends StreamOptions>(options: T | undefined): T {
  const baseFetch = options?.fetch ?? globalThis.fetch
  return { ...(options ?? {}), fetch: subscriptionFetch(baseFetch) } as T
}

function withFastMode<T extends StreamOptions>(
  modelId: string,
  options: T,
  fastMode: FastModeAccess | undefined,
): T {
  const sessionId = options.sessionId
  if (
    fastMode === undefined ||
    sessionId === undefined ||
    !fastMode.enabled(sessionId) ||
    !fastMode.supports(modelId)
  ) {
    return options
  }
  const previous = options.onPayload
  return {
    ...options,
    onPayload: async (payload, model) => {
      const next = previous === undefined ? payload : await previous(payload, model)
      const resolved = next === undefined ? payload : next
      if (typeof resolved !== "object" || resolved === null) return resolved
      return { ...resolved, service_tier: "priority" }
    },
  } as T
}

export function createPiModels(models: readonly StoredModel[]): Model<"openai-responses">[] {
  return models.map((model) => ({
    id: model.id,
    name: model.name,
    api: "openai-responses",
    provider: PROVIDER_ID,
    type: "chat",
    baseUrl: RESOURCE,
    reasoning: model.reasoning,
    input: [...model.input],
    contextWindow: model.contextWindow,
    maxTokens: MAX_OUTPUT_TOKENS,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ...(model.reasoning && model.thinkingLevelMap !== undefined
      ? { thinkingLevelMap: { ...model.thinkingLevelMap } }
      : {}),
    compat: {
      supportsMaxOutputTokens: false,
      supportsAdditionalTools: true,
      supportsMidConvoSystemMessages: true,
      supportsStrictMode: true,
      supportsLongCacheRetention: false,
    },
  }))
}

export function createPiProvider(
  models: readonly Model<"openai-responses">[],
  api: ProviderStreams = openAIResponsesApi(),
  fastMode?: FastModeAccess,
): Provider {
  return {
    id: PROVIDER_ID,
    name: DISPLAY_NAME,
    auth: {
      apiKey: {
        name: "ChatGPT",
        resolve: async () => ({ auth: {}, source: "ChatGPT" }),
      },
    },
    getModels: () => models,
    stream: (model, context, options) =>
      api.stream(
        model,
        context,
        withFastMode(model.id, withSubscriptionFetch(stripTemperature(options)), fastMode),
      ),
    streamSimple: (model, context, options) =>
      api.streamSimple(
        model,
        context,
        withFastMode(model.id, withSubscriptionFetch(stripTemperature(options)), fastMode),
      ),
  }
}
