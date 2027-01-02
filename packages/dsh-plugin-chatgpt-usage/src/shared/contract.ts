export const PACKAGE_NAME = "@loutres/dsh-plugin-chatgpt-usage"
export const SERVICE_NAME = "chatgptUsage"
export const DEVICE_CODE_TTL_MS = 15 * 60 * 1000

export interface ChatGPTSubscriptionAccount {
  currentEmail(): Promise<string | null>
  subscribe(listener: (email: string | null) => void): () => void
  onAnswerEnded(listener: () => void): () => void
}

export type CodexUsageState =
  | "codex-not-found"
  | "codex-unsupported"
  | "signed-out"
  | "signing-in"
  | "loading"
  | "ready"
  | "error"

export const USAGE_ERROR_CODES = [
  "codex-not-found",
  "codex-unsupported",
  "protocol-error",
  "timeout",
  "process-exited",
  "invalid-response",
  "process-failed",
  "setup-failed",
  "read-failed",
  "login-failed",
  "login-timed-out",
  "logout-failed",
] as const

export type UsageErrorCode = (typeof USAGE_ERROR_CODES)[number]

export const USAGE_NOTICES = ["logout-failed"] as const

export type UsageNotice = (typeof USAGE_NOTICES)[number]

export interface UsageWindow {
  usedPercent: number
  durationMins: number | null
  resetsAt: number | null
}

export interface UsageCredits {
  hasCredits: boolean
  unlimited: boolean
  balance: string | null
}

export interface UsageSnapshot {
  observedAt: number
  windows: readonly UsageWindow[]
  credits: UsageCredits | null
  planType: string | null
}

export interface PendingLogin {
  verificationUrl: string
  userCode: string
  expiresAt: number
}

export type CodexAccountState = "unknown" | "signed-in" | "signed-out"

export interface UsageStatus {
  state: CodexUsageState
  codexAccount: CodexAccountState
  codexEmail: string | null
  chatgptEmail: string | null
  accountMismatch: boolean
  pendingLogin: PendingLogin | null
  snapshot: UsageSnapshot | null
  stale: boolean
  lastLoginError: UsageErrorCode | null
  lastReadError: UsageErrorCode | null
  notice: UsageNotice | null
}

export type UsageStreamState = { kind: "empty" } | { kind: "status"; status: UsageStatus }
