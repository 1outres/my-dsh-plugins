import { describe, expect, it } from "vitest"
import {
  AGENT_NAME_HINT,
  AUTHORIZE_URL,
  DYNAMIC_CLIENT_ID,
  REDIRECT_URI,
  RESOURCE,
  SCOPE,
} from "../../src/contract"
import { buildAuthorizeUrl } from "../../src/oauth/authorize"

const base = {
  hostId: "urn:uuid:11111111-1111-4111-8111-111111111111",
  state: "state-value",
  nonce: "nonce-value",
  challenge: "challenge-value",
}

describe("buildAuthorizeUrl", () => {
  it("builds a first-registration request", () => {
    const url = new URL(
      buildAuthorizeUrl({
        ...base,
        clientId: DYNAMIC_CLIENT_ID,
        agentNameHint: AGENT_NAME_HINT,
      }),
    )
    expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE_URL)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: DYNAMIC_CLIENT_ID,
      agent_name_hint: AGENT_NAME_HINT,
      ext_agent_host_id: base.hostId,
      response_type: "code",
      redirect_uri: REDIRECT_URI,
      scope: SCOPE,
      resource: RESOURCE,
      state: base.state,
      nonce: base.nonce,
      code_challenge_method: "S256",
      code_challenge: base.challenge,
    })
  })

  it("builds a returning request with hints and no agent name", () => {
    const url = new URL(
      buildAuthorizeUrl({
        ...base,
        clientId: "oaiapp_saved",
        idTokenHint: "kept-id-token",
        loginHint: "user+tag@example.com",
      }),
    )
    expect(url.searchParams.get("client_id")).toBe("oaiapp_saved")
    expect(url.searchParams.has("agent_name_hint")).toBe(false)
    expect(url.searchParams.get("id_token_hint")).toBe("kept-id-token")
    expect(url.searchParams.get("login_hint")).toBe("user+tag@example.com")
  })

  it("omits hints that are absent", () => {
    const url = new URL(buildAuthorizeUrl({ ...base, clientId: "oaiapp_saved" }))
    expect(url.searchParams.has("id_token_hint")).toBe(false)
    expect(url.searchParams.has("login_hint")).toBe(false)
    expect(url.searchParams.has("agent_name_hint")).toBe(false)
  })
})
