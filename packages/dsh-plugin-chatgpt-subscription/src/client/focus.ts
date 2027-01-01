import type { SubscriptionState } from "../contract"

export type FocusTarget =
  | "continue"
  | "sign-in-link"
  | "status"
  | "confirm-sign-out"
  | "sign-out"
  | "signed-in-status"
  | undefined

export interface FocusState {
  readonly state: SubscriptionState | undefined
  readonly confirmingSignOut: boolean
  readonly completing: boolean
}

export function focusTarget(previous: FocusState, next: FocusState): FocusTarget {
  if (previous.state === undefined) return undefined
  if (next.state === "signed-in" && previous.confirmingSignOut !== next.confirmingSignOut) {
    return next.confirmingSignOut ? "confirm-sign-out" : "sign-out"
  }
  if (next.state === "signing-in") {
    if (next.completing && !previous.completing) return "status"
    if (!next.completing && previous.state !== "signing-in") return "sign-in-link"
  }
  if (previous.state !== next.state) {
    if (next.state === "signed-out" || next.state === "sign-in-expired") return "continue"
    if (next.state === "signed-in") return "signed-in-status"
  }
  return undefined
}
