import {
  type LlmModelInfo,
  type LlmResolvedModelInfo,
  ReasoningEffortId,
} from "@deepseek-ai/dsh-llm"
import { PROVIDER_ID } from "../contract"
import { KNOWN_EFFORTS, type KnownEffort, type StoredModel } from "../models/schema"

export function supportedEfforts(model: StoredModel): KnownEffort[] {
  if (!model.reasoning) return []
  return KNOWN_EFFORTS.filter((level) => {
    const mapped = model.thinkingLevelMap?.[level]
    if (mapped === null) return false
    if (level === "xhigh" || level === "max") return mapped !== undefined
    return true
  })
}

function capitalize(level: string): string {
  return `${level.charAt(0).toUpperCase()}${level.slice(1)}`
}

export function modelSummary(model: StoredModel): LlmModelInfo {
  return {
    provider: PROVIDER_ID,
    id: model.id,
    name: model.name,
    ...(model.description === undefined ? {} : { description: model.description }),
    inputModalities: [...model.input],
  }
}

export function resolvedModelInfo(model: StoredModel): LlmResolvedModelInfo {
  const efforts = supportedEfforts(model)
  const defaultEffort =
    model.defaultEffort !== undefined && efforts.includes(model.defaultEffort)
      ? model.defaultEffort
      : undefined
  return {
    provider: PROVIDER_ID,
    id: model.id,
    name: model.name,
    ...(model.description === undefined ? {} : { description: model.description }),
    inputModalities: [...model.input],
    context: { contextWindow: model.contextWindow },
    ...(efforts.length === 0
      ? {}
      : {
          reasoning: {
            efforts: efforts.map((level) => ({
              id: ReasoningEffortId(level),
              name: capitalize(level),
            })),
            ...(defaultEffort === undefined
              ? {}
              : { defaultEffort: ReasoningEffortId(defaultEffort) }),
          },
        }),
    systemPromptUpdate: "in-history",
    toolUpdate: "addition-only",
  }
}
