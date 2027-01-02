import { resolveRetryPolicy } from "@deepseek-ai/dsh-llm"
import type { ResolvedPiAiProviderProfile } from "@deepseek-ai/dsh-llm-pi-ai"
import { DISPLAY_NAME, PROVIDER_ID } from "../contract"
import type { StoredModel } from "../models/schema"
import { createPiModels, createPiProvider } from "./pi-models"

const STREAM_IDLE_TIMEOUT_MS = 300_000
const MAX_REQUEST_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_REQUEST_IMAGES = 50
const IMAGE_OFFLOAD_COUNT_QUANTUM = 10
const REQUEST_IMAGE_BUDGET_COUNT = 20
const REQUEST_IMAGE_PIXEL_BUDGET = 2048 * 2048

export function createProfile(
  models: readonly StoredModel[],
  fastMode?: (sessionId: string) => boolean,
): ResolvedPiAiProviderProfile {
  const fastModeAccess =
    fastMode === undefined
      ? undefined
      : {
          enabled: fastMode,
          supports: (modelId: string) =>
            models.some((model) => model.id === modelId && model.supportsFastMode === true),
        }
  return {
    provider: PROVIDER_ID,
    displayName: DISPLAY_NAME,
    streamIdleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
    maxRequestImageBytes: MAX_REQUEST_IMAGE_BYTES,
    maxRequestImages: MAX_REQUEST_IMAGES,
    imageOffloadCountQuantum: IMAGE_OFFLOAD_COUNT_QUANTUM,
    requestImageBudgetCount: REQUEST_IMAGE_BUDGET_COUNT,
    requestImagePixelBudget: REQUEST_IMAGE_PIXEL_BUDGET,
    retryPolicy: resolveRetryPolicy(undefined, `${PROVIDER_ID} retry policy`),
    piProvider: createPiProvider(createPiModels(models), undefined, fastModeAccess),
    modelErrors: new Map(),
    configuredMaxTokens: new Map(),
  }
}

export function createProfiles(
  models: readonly StoredModel[],
  fastMode?: (sessionId: string) => boolean,
): ReadonlyMap<string, ResolvedPiAiProviderProfile> {
  return new Map([[PROVIDER_ID, createProfile(models, fastMode)]])
}
