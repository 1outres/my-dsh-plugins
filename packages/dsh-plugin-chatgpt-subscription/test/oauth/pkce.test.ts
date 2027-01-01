import { describe, expect, it } from "vitest"
import { challengeOf, createHostId, createSecrets, createVerifier } from "../../src/oauth/pkce"

describe("pkce", () => {
  it("builds the S256 challenge without padding", () => {
    expect(challengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    )
  })

  it("makes a fresh url-safe verifier of valid length", () => {
    const first = createVerifier()
    const second = createVerifier()
    expect(first).not.toBe(second)
    expect(first).toMatch(/^[A-Za-z0-9_-]{43,128}$/u)
  })

  it("makes fresh state, nonce and verifier with a matching challenge", () => {
    const first = createSecrets()
    const second = createSecrets()
    expect(first.state).not.toBe(second.state)
    expect(first.nonce).not.toBe(second.nonce)
    expect(first.verifier).not.toBe(second.verifier)
    expect(first.challenge).toBe(challengeOf(first.verifier))
    for (const value of [first.state, first.nonce]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43,128}$/u)
    }
  })

  it("makes a fresh uuid v4 host id", () => {
    const first = createHostId()
    const second = createHostId()
    expect(first).not.toBe(second)
    expect(first).toMatch(
      /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    )
  })
})
