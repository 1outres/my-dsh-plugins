import { describe, expect, it } from "vitest"
import { focusTarget } from "../../src/client/focus"

describe("settings focus target", () => {
  it("moves focus to the confirm button when sign-out confirmation opens", () => {
    expect(
      focusTarget(
        { state: "signed-in", confirmingSignOut: false, completing: false },
        { state: "signed-in", confirmingSignOut: true, completing: false },
      ),
    ).toBe("confirm-sign-out")
  })

  it("returns focus to the sign-out button when confirmation closes", () => {
    expect(
      focusTarget(
        { state: "signed-in", confirmingSignOut: true, completing: false },
        { state: "signed-in", confirmingSignOut: false, completing: false },
      ),
    ).toBe("sign-out")
  })

  it("moves focus to Continue when cancel returns to signed out", () => {
    expect(
      focusTarget(
        { state: "signing-in", confirmingSignOut: false, completing: false },
        { state: "signed-out", confirmingSignOut: false, completing: false },
      ),
    ).toBe("continue")
    expect(
      focusTarget(
        { state: "signing-in", confirmingSignOut: false, completing: false },
        { state: "sign-in-expired", confirmingSignOut: false, completing: false },
      ),
    ).toBe("continue")
  })

  it("moves focus to the sign-in link after starting from signed out or expired", () => {
    for (const state of ["signed-out", "sign-in-expired"] as const) {
      expect(
        focusTarget(
          { state, confirmingSignOut: false, completing: false },
          { state: "signing-in", confirmingSignOut: false, completing: false },
        ),
      ).toBe("sign-in-link")
    }
  })

  it("moves focus to the status while completing", () => {
    expect(
      focusTarget(
        { state: "signing-in", confirmingSignOut: false, completing: false },
        { state: "signing-in", confirmingSignOut: false, completing: true },
      ),
    ).toBe("status")
    expect(
      focusTarget(
        { state: "signed-out", confirmingSignOut: false, completing: false },
        { state: "signing-in", confirmingSignOut: false, completing: true },
      ),
    ).toBe("status")
    expect(
      focusTarget(
        { state: "signing-in", confirmingSignOut: false, completing: true },
        { state: "signing-in", confirmingSignOut: false, completing: true },
      ),
    ).toBeUndefined()
  })

  it("moves focus to the signed-in status when sign-in completes", () => {
    expect(
      focusTarget(
        { state: "signing-in", confirmingSignOut: false, completing: true },
        { state: "signed-in", confirmingSignOut: false, completing: false },
      ),
    ).toBe("signed-in-status")
  })

  it("leaves focus alone when nothing relevant changed", () => {
    expect(
      focusTarget(
        { state: "signed-in", confirmingSignOut: false, completing: false },
        { state: "signed-in", confirmingSignOut: false, completing: false },
      ),
    ).toBeUndefined()
    expect(
      focusTarget(
        { state: undefined, confirmingSignOut: false, completing: false },
        { state: "signing-in", confirmingSignOut: false, completing: false },
      ),
    ).toBeUndefined()
  })
})
