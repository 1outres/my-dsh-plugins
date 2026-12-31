import type { Agent, PreStepDecision } from "@deepseek-ai/dsh-agent"
import { LlmError } from "@deepseek-ai/dsh-llm"
import { modelAllowed, modelNotAllowedMessage } from "../core/model-policy"
import type { ModelRoute } from "../core/types"
import { isSubagentChild } from "./child"

export const MODEL_NOT_ALLOWED_CODE = "FREEHAND_MODEL_NOT_ALLOWED"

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
      payload.agent.inbox.clear()
      throw LlmError.fromFailure({
        code: MODEL_NOT_ALLOWED_CODE,
        message: modelNotAllowedMessage(config.models, payload.modelSelection, config.childPreset),
      })
    }
    return next()
  }
}
