import type { TokenUsage } from "@deepseek-ai/dsh-llm"
import { priceKey } from "./meter"
import type { RouteTokens, UsageEvent, UsageState } from "./types"

export function emptyUsage(): UsageState {
  return { modelCalls: 0, lastContextTokens: 0, lastRoute: null, startedAt: null, byRoute: {} }
}

export function foldUsage(state: UsageState, event: UsageEvent): UsageState {
  switch (event.kind) {
    case "turn-start":
      return state.startedAt === null ? { ...state, startedAt: event.time } : state
    case "model-call": {
      const route = { provider: event.route.provider, model: event.route.model }
      if (event.usage === null) {
        return { ...state, modelCalls: state.modelCalls + 1, lastRoute: route }
      }
      const key = priceKey(route.provider, route.model)
      return {
        ...state,
        modelCalls: state.modelCalls + 1,
        lastContextTokens: contextTokens(event.usage),
        lastRoute: route,
        byRoute: { ...state.byRoute, [key]: addTokens(state.byRoute[key], event.usage) },
      }
    }
  }
}

function contextTokens(usage: TokenUsage): number {
  return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
}

function addTokens(tokens: RouteTokens | undefined, usage: TokenUsage): RouteTokens {
  return {
    inputTokens: (tokens?.inputTokens ?? 0) + usage.inputTokens,
    cacheReadTokens: (tokens?.cacheReadTokens ?? 0) + (usage.cacheReadTokens ?? 0),
    cacheWriteTokens: (tokens?.cacheWriteTokens ?? 0) + (usage.cacheWriteTokens ?? 0),
    outputTokens: (tokens?.outputTokens ?? 0) + usage.outputTokens,
  }
}
