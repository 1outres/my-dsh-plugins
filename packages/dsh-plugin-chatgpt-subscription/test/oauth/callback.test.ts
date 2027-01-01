import { describe, expect, it } from "vitest"
import { parseCallbackUrl } from "../../src/oauth/callback"

describe("parseCallbackUrl", () => {
  it("reads the code, state, client id and scope", () => {
    const parsed = parseCallbackUrl(
      "http://127.0.0.1:1455/auth/callback?code=abc&state=st&client_id=oaiapp_1&scope=openid+email",
    )
    expect(parsed).toEqual({
      ok: true,
      value: {
        code: "abc",
        state: "st",
        clientId: "oaiapp_1",
        error: undefined,
        errorDescription: undefined,
        scope: "openid email",
      },
    })
  })

  it("reads an authorization error", () => {
    const parsed = parseCallbackUrl(
      "http://127.0.0.1:1455/auth/callback?state=st&error=access_denied&error_description=Denied",
    )
    expect(parsed).toEqual({
      ok: true,
      value: {
        code: undefined,
        state: "st",
        clientId: undefined,
        error: "access_denied",
        errorDescription: "Denied",
        scope: undefined,
      },
    })
  })

  it.each([
    "not a url",
    "https://127.0.0.1:1455/auth/callback?code=a&state=b",
    "http://localhost:1455/auth/callback?code=a&state=b",
    "http://127.0.0.1:1456/auth/callback?code=a&state=b",
    "http://127.0.0.1:1455/callback?code=a&state=b",
    "http://127.0.0.1:1455/auth/callback/extra?code=a&state=b",
  ])("rejects %s", (raw) => {
    expect(parseCallbackUrl(raw)).toEqual({ ok: false, code: "callback-invalid" })
  })
})
