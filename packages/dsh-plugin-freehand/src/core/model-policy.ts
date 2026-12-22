import type { FreehandConfig } from "../config"
import type { ModelRoute } from "./types"

export const MODEL_POLICY_SERVICE = "freehandModelPolicy"

export interface ModelPolicy {
  readonly models: readonly ModelRoute[]
  readonly presetForOtherModels: string
}

export function policyOf(config: FreehandConfig): ModelPolicy {
  return { models: config.models, presetForOtherModels: config.presetForOtherModels }
}

export function sameModel(left: ModelRoute, right: ModelRoute): boolean {
  return left.provider === right.provider && left.model === right.model
}

export function modelAllowed(models: readonly ModelRoute[], selection: ModelRoute): boolean {
  return models.some((entry) => sameModel(entry, selection))
}

export function allowedModelList(models: readonly ModelRoute[]): string {
  return models.map((entry) => `${entry.provider}/${entry.model}`).join(", ")
}

export function modelNotAllowedMessage(
  models: readonly ModelRoute[],
  selection: ModelRoute,
  childPreset: string,
): string {
  return `The freehand preset runs only with ${allowedModelList(models)}. This subagent uses ${selection.provider}/${selection.model}. Start it again with one of these models, or with the "${childPreset}" preset.`
}
