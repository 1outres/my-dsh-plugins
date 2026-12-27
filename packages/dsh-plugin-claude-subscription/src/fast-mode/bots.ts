import { PROVIDER_ID } from "../contract"
import type { FastModeApiDeps } from "./api"

export interface BotFastModeBackend {
  readonly provider: string
  supports(model: string): Promise<boolean>
  enabled(sessionId: string): boolean
  setEnabled(sessionId: string, enabled: boolean): Promise<void>
}

export interface BotService {
  registerFastModeBackend(backend: BotFastModeBackend): () => void
}

export function isBotService(value: unknown): value is BotService {
  if (typeof value !== "object" || value === null) return false
  const face = value as Partial<BotService>
  return typeof face.registerFastModeBackend === "function"
}

export function createBotFastModeBackend(deps: FastModeApiDeps): BotFastModeBackend {
  return {
    provider: PROVIDER_ID,
    supports: (model) => deps.supports(model),
    enabled: (sessionId) => deps.store.enabled(sessionId),
    setEnabled: (sessionId, enabled) => deps.store.setEnabled(sessionId, enabled),
  }
}
