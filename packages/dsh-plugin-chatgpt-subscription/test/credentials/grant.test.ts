import { describe, expect, it } from "vitest"
import type { Grant } from "../../src/contract"
import { ACCOUNT_KEY, InvalidGrantRecordError, parseGrantRecord } from "../../src/credentials/grant"

const GRANT: Grant = {
  accessToken: "access",
  refreshToken: "refresh",
  clientId: "oaiapp_1",
  subject: "subject-1",
  email: "user@example.com",
  idToken: "id-token",
  expiresAt: 1_700_003_600_000,
  scopes: ["openid", "chatgpt.tokens.use.direct"],
}

describe("grant record", () => {
  it("addresses the account record under the plugin scope", () => {
    expect(ACCOUNT_KEY).toBe("chatgpt-subscription/account")
  })

  it("reads an absent record as undefined", () => {
    expect(parseGrantRecord(undefined)).toBeUndefined()
  })

  it("reads a valid grant record", () => {
    expect(parseGrantRecord({ kind: "grant", payload: GRANT })).toEqual(GRANT)
  })

  it("rejects a record that is not a grant", () => {
    expect(() => parseGrantRecord({ kind: "api-key", key: "secret" })).toThrow(
      InvalidGrantRecordError,
    )
  })

  it("rejects a malformed grant payload", () => {
    for (const payload of [
      { ...GRANT, accessToken: "" },
      { ...GRANT, expiresAt: "later" },
      { ...GRANT, scopes: "openid" },
      { ...GRANT, clientId: "" },
      { ...GRANT, subject: "" },
      { ...GRANT, email: 3 },
      { accessToken: "access" },
    ]) {
      expect(() => parseGrantRecord({ kind: "grant", payload })).toThrow(InvalidGrantRecordError)
    }
  })
})
