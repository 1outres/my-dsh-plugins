import { describe, expect, it } from "vitest"
import { focusTarget, type SettingsFocusState } from "../src/client/focus"

function state(overrides: Partial<SettingsFocusState> = {}): SettingsFocusState {
  return {
    state: "signed-out",
    pendingLogin: false,
    confirmingSignOut: false,
    lastLoginError: null,
    ...overrides,
  }
}

describe("settings focus", () => {
  it("does nothing on the first status", () => {
    expect(focusTarget(state({ state: undefined }), state())).toBeUndefined()
    expect(focusTarget(state({ state: undefined }), state({ state: "signing-in" }))).toBeUndefined()
  })

  it("moves to the waiting text when a login starts", () => {
    expect(focusTarget(state(), state({ state: "signing-in" }))).toBe("waiting")
  })

  it("moves to the sign-in link when the code arrives", () => {
    expect(
      focusTarget(
        state({ state: "signing-in" }),
        state({ state: "signing-in", pendingLogin: true }),
      ),
    ).toBe("sign-in-link")
  })

  it("moves to the sign-in link when the code is there with the start", () => {
    expect(focusTarget(state(), state({ state: "signing-in", pendingLogin: true }))).toBe(
      "sign-in-link",
    )
  })

  it("moves to the status when the login ends successfully", () => {
    expect(
      focusTarget(state({ state: "signing-in", pendingLogin: true }), state({ state: "loading" })),
    ).toBe("status")
  })

  it("moves to the status when the login fails or times out", () => {
    expect(
      focusTarget(
        state({ state: "signing-in", pendingLogin: true }),
        state({ state: "signed-out", lastLoginError: "login-timed-out" }),
      ),
    ).toBe("status")
    expect(
      focusTarget(
        state({ state: "signing-in", pendingLogin: true }),
        state({ state: "ready", lastLoginError: "login-failed" }),
      ),
    ).toBe("status")
  })

  it("moves to the sign-in button after a cancel", () => {
    expect(
      focusTarget(
        state({ state: "signing-in", pendingLogin: true }),
        state({ state: "signed-out" }),
      ),
    ).toBe("sign-in")
    expect(focusTarget(state({ state: "loading" }), state({ state: "signed-out" }))).toBe("sign-in")
  })

  it("keeps focus on the status when loading ends ready", () => {
    expect(focusTarget(state({ state: "loading" }), state({ state: "ready" }))).toBeUndefined()
  })

  it("moves to the sign-in button after sign-out completes", () => {
    expect(focusTarget(state({ state: "ready" }), state({ state: "signed-out" }))).toBe("sign-in")
  })

  it("moves to the status when a section disappears into codex-not-found", () => {
    expect(focusTarget(state({ state: "ready" }), state({ state: "codex-not-found" }))).toBe(
      "status",
    )
    expect(focusTarget(state({ state: "signed-out" }), state({ state: "codex-not-found" }))).toBe(
      "status",
    )
    expect(focusTarget(state({ state: "loading" }), state({ state: "codex-not-found" }))).toBe(
      "status",
    )
  })

  it("moves to the sign-out controls when confirmation opens or closes", () => {
    expect(
      focusTarget(state({ state: "ready" }), state({ state: "ready", confirmingSignOut: true })),
    ).toBe("confirm-sign-out")
    expect(
      focusTarget(state({ state: "ready", confirmingSignOut: true }), state({ state: "ready" })),
    ).toBe("sign-out")
  })
})
