import { MAX_TIMEOUT_SECONDS, MIN_TIMEOUT_SECONDS } from "./core/bash-output"

export const SETTINGS_NAMESPACE = "freehand"

export interface NumberLimit {
  readonly min: number
  readonly max?: number
}

export const SETTINGS_LIMITS = {
  bashTimeoutSeconds: { min: MIN_TIMEOUT_SECONDS, max: MAX_TIMEOUT_SECONDS },
  toolOutputMaxChars: { min: 1 },
  outputReadMaxBytes: { min: 1024 },
  instructionMaxChars: { min: 1 },
  bridge: {
    maxRequestBytes: { min: 1024 },
    maxTextChars: { min: 1024 },
    maxQueuePerCall: { min: 0 },
    maxConnections: { min: 1 },
    requestTimeoutMs: { min: 1000 },
  },
  cleanup: {
    outputMaxAgeDays: { min: 1 },
    maxOutputBytes: { min: 1 },
    intervalMinutes: { min: 1 },
  },
} as const
