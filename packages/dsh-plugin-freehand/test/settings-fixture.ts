import type { ScopeSnapshot } from "../src/client/settings/form-state"

export const BASE = {
  bashTimeoutSeconds: 120,
  toolOutputMaxChars: 40000,
  outputReadMaxBytes: 4000000,
  instructionMaxChars: 40000,
  progressUpdates: true,
  prices: {},
  droppedReminderSources: ["skill-catalog"],
  models: [{ provider: "lab", model: "lab-opus" }],
  childPreset: "standard",
  presetForOtherModels: "standard",
  bridge: {
    enabled: true,
    deny: ["bash"],
    maxRequestBytes: 1000000,
    maxTextChars: 400000,
    maxQueuePerCall: 8,
    maxConnections: 16,
    requestTimeoutMs: 30000,
  },
  cleanup: {
    enabled: true,
    outputMaxAgeDays: 30,
    maxOutputBytes: 2000000000,
    intervalMinutes: 360,
  },
}

export function snapshotOf(
  user: Record<string, unknown>,
  overrides: Partial<ScopeSnapshot> = {},
): ScopeSnapshot {
  const value = {
    ...BASE,
    ...user,
    bridge: { ...BASE.bridge, ...(user.bridge as object | undefined) },
    cleanup: { ...BASE.cleanup, ...(user.cleanup as object | undefined) },
  }
  return { status: "ready", value, base: BASE, user, revision: 3, writable: true, ...overrides }
}
