import type { UsageErrorCode, UsageSnapshot } from "../../shared/contract"
import type { CodexRateLimits } from "../codex/app-server"
import { CodexError, type CodexErrorCode } from "../codex/errors"

export function emailsMismatch(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return false
  return left.trim().toLowerCase() !== right.trim().toLowerCase()
}

export function snapshotFromCodex(
  limits: CodexRateLimits,
  accountPlanType: string | null,
  observedAt: number,
): UsageSnapshot {
  const windows = [limits.primary, limits.secondary]
    .filter((window) => window !== null)
    .map((window) => ({
      usedPercent: window.usedPercent,
      durationMins: window.windowDurationMins,
      resetsAt: window.resetsAt === null ? null : window.resetsAt * 1000,
    }))
  return {
    observedAt,
    windows,
    credits:
      limits.credits === null
        ? null
        : {
            hasCredits: limits.credits.hasCredits,
            unlimited: limits.credits.unlimited,
            balance: limits.credits.balance,
          },
    planType: limits.planType ?? accountPlanType,
  }
}

export function usageErrorCodeFromCodex(code: CodexErrorCode): UsageErrorCode {
  switch (code) {
    case "codex-not-found":
    case "codex-unsupported":
    case "protocol-error":
    case "timeout":
    case "process-exited":
    case "invalid-response":
    case "process-failed":
    case "setup-failed":
    case "read-failed":
    case "login-failed":
    case "login-timed-out":
    case "logout-failed":
      return code
    default:
      return "read-failed"
  }
}

export function usageErrorCode(error: unknown): UsageErrorCode {
  if (!(error instanceof CodexError)) return "read-failed"
  return usageErrorCodeFromCodex(error.code)
}
