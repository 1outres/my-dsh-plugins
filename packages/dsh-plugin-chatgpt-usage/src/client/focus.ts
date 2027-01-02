import type { CodexUsageState, UsageErrorCode } from "../shared/contract"

export interface SettingsFocusState {
  readonly state: CodexUsageState | undefined
  readonly pendingLogin: boolean
  readonly confirmingSignOut: boolean
  readonly lastLoginError: UsageErrorCode | null
}

export type SettingsFocusTarget =
  | "waiting"
  | "sign-in-link"
  | "status"
  | "sign-in"
  | "confirm-sign-out"
  | "sign-out"
  | undefined

export function focusTarget(
  previous: SettingsFocusState,
  next: SettingsFocusState,
): SettingsFocusTarget {
  if (previous.state === undefined) return undefined
  if (previous.confirmingSignOut !== next.confirmingSignOut) {
    return next.confirmingSignOut ? "confirm-sign-out" : "sign-out"
  }
  if (previous.state !== "signing-in" && next.state === "signing-in") {
    return next.pendingLogin ? "sign-in-link" : "waiting"
  }
  if (previous.state === "signing-in" && next.state === "signing-in") {
    return !previous.pendingLogin && next.pendingLogin ? "sign-in-link" : undefined
  }
  if (previous.state === "signing-in" && next.state !== "signing-in") {
    if (next.state === "signed-out" && next.lastLoginError === null) return "sign-in"
    return "status"
  }
  if (previous.state === "loading") {
    if (next.state === "signed-out") return "sign-in"
    if (next.state === "codex-not-found" || next.state === "codex-unsupported") return "status"
    return undefined
  }
  if (
    (next.state === "codex-not-found" || next.state === "codex-unsupported") &&
    previous.state !== next.state
  ) {
    return "status"
  }
  if (next.state === "signed-out" && previous.state !== "signed-out") return "sign-in"
  return undefined
}
