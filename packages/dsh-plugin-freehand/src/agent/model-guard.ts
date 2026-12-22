import type { Agent, PreStepDecision } from "@deepseek-ai/dsh-agent"
import { HarnessError } from "@deepseek-ai/dsh-error"
import { modelAllowed, modelNotAllowedMessage } from "../core/model-policy"
import type { ModelRoute } from "../core/types"
import { isSubagentChild } from "./child"

export const MODEL_NOT_ALLOWED_CODE = "FREEHAND_MODEL_NOT_ALLOWED"

export class FreehandModelError extends HarnessError {
  constructor(message: string) {
    super(message, MODEL_NOT_ALLOWED_CODE)
    this.name = "FreehandModelError"
  }
}

export interface ModelGuardConfig {
  readonly models: readonly ModelRoute[]
  readonly childPreset: string
}

export interface ModelGuardPayload {
  readonly agent: Agent
  readonly modelSelection: Readonly<ModelRoute>
}

export type ModelGuard = (
  payload: ModelGuardPayload,
  next: () => Promise<PreStepDecision>,
) => Promise<PreStepDecision>

export function createModelGuard(config: ModelGuardConfig): ModelGuard {
  return async (payload, next) => {
    if (isSubagentChild(payload.agent) && !modelAllowed(config.models, payload.modelSelection)) {
      throw new FreehandModelError(
        modelNotAllowedMessage(config.models, payload.modelSelection, config.childPreset),
      )
    }
    return next()
  }
}
