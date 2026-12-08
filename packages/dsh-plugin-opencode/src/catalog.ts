import type { Api, Model, Provider } from "@earendil-works/pi-ai"

/** One entry of opencode.ai's `GET /models` answer, reduced to the fields read here. */
export interface LiveModel {
  id: string
  name?: string
  type?: string
  modalities?: { input?: string[] }
  capabilities?: {
    tools?: { supported?: boolean }
    reasoning?: { supported?: boolean; toggle?: boolean; effort?: string[] }
  }
  limit?: { context?: number; output?: number }
  recommended_api?: string
  api?: Record<string, { base_url?: string }>
}

/** opencode's API names for the protocols pi-ai's opencode providers implement. */
const PROTOCOLS: Record<string, Api> = {
  "chat-completions": "openai-completions",
  responses: "openai-responses",
  messages: "anthropic-messages",
  "generate-content": "google-generative-ai",
}

const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const

/** Parses a `GET /models` body; anything unexpected yields an empty list. */
export function parseLiveModels(body: unknown): LiveModel[] {
  const data = (body as { data?: unknown } | undefined)?.data
  if (!Array.isArray(data)) return []
  return data.filter(
    (entry): entry is LiveModel =>
      typeof entry === "object" && entry !== null && typeof entry.id === "string",
  )
}

/** The pi-ai protocol and endpoint a live model is served on, preferring opencode's recommendation. */
function routeOf(live: LiveModel): { api: Api; baseUrl: string } | undefined {
  const names = Object.keys(live.api ?? {})
  const ordered =
    live.recommended_api !== undefined && names.includes(live.recommended_api)
      ? [live.recommended_api, ...names.filter((name) => name !== live.recommended_api)]
      : names
  for (const name of ordered) {
    const api = PROTOCOLS[name]
    const baseUrl = live.api?.[name]?.base_url
    if (api === undefined || typeof baseUrl !== "string") continue
    // pi-ai's Anthropic client appends /v1 itself.
    return {
      api,
      baseUrl: api === "anthropic-messages" ? baseUrl.replace(/\/v1\/?$/, "") : baseUrl,
    }
  }
  return undefined
}

/**
 * A pi-ai model for a chat model the installed catalog does not describe yet.
 * Undefined when the model takes no tools (an agent cannot use it) or speaks
 * no protocol pi-ai's opencode provider implements.
 */
export function modelFromLive(provider: string, live: LiveModel): Model<Api> | undefined {
  if (live.type !== undefined && live.type !== "chat") return undefined
  if (live.capabilities?.tools?.supported !== true) return undefined
  const route = routeOf(live)
  if (route === undefined) return undefined
  const reasoning = live.capabilities?.reasoning?.supported === true
  const efforts = live.capabilities?.reasoning?.effort ?? []
  const thinkingLevelMap: Record<string, string | null> = {}
  if (reasoning) {
    if (live.capabilities?.reasoning?.toggle !== true) thinkingLevelMap.off = null
    for (const level of LEVELS) thinkingLevelMap[level] = efforts.includes(level) ? level : null
  }
  const images = (live.modalities?.input ?? []).some((type) => type.startsWith("image"))
  const model = {
    id: live.id,
    name: live.name ?? live.id,
    api: route.api,
    provider,
    baseUrl: route.baseUrl,
    reasoning,
    input: images ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: live.limit?.context ?? 128_000,
    maxTokens: live.limit?.output ?? 32_000,
    ...(reasoning && efforts.length > 0 ? { thinkingLevelMap } : {}),
    ...(route.api === "openai-completions"
      ? { compat: { supportsStore: false, maxTokensField: "max_tokens" } }
      : {}),
    type: "chat",
  }
  return model as unknown as Model<Api>
}

/**
 * The chat models a route serves: the live list in opencode's order, each
 * taken from the installed catalog when it describes the model (its compat and
 * reasoning switches are hand-tuned) and converted from the live entry
 * otherwise. Without a live list the installed catalog is served unchanged.
 */
export function mergeModels(
  provider: string,
  catalog: readonly Model<Api>[],
  live: readonly LiveModel[] | undefined,
): Model<Api>[] {
  if (live === undefined || live.length === 0) return [...catalog]
  const known = new Map(catalog.map((model) => [model.id, model]))
  const models: Model<Api>[] = []
  for (const entry of live) {
    const model = known.get(entry.id) ?? modelFromLive(provider, entry)
    if (model !== undefined) models.push(model)
  }
  return models
}

/** The installed provider with its chat models replaced; requests still go through its own API implementations. */
export function withModels(base: Provider, models: readonly Model<Api>[]): Provider {
  const list = [...models]
  return { ...base, getModels: () => list, getAllModels: () => list }
}
