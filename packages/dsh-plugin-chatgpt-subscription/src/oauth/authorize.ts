import { AUTHORIZE_URL, REDIRECT_URI, RESOURCE, SCOPE } from "../contract"

export interface AuthorizeRequest {
  readonly clientId: string
  readonly hostId: string
  readonly state: string
  readonly nonce: string
  readonly challenge: string
  readonly agentNameHint?: string
  readonly idTokenHint?: string
  readonly loginHint?: string
  readonly redirectUri?: string
}

export function buildAuthorizeUrl(request: AuthorizeRequest): string {
  const url = new URL(AUTHORIZE_URL)
  const params = url.searchParams
  params.set("client_id", request.clientId)
  if (request.agentNameHint !== undefined) params.set("agent_name_hint", request.agentNameHint)
  params.set("ext_agent_host_id", request.hostId)
  if (request.idTokenHint !== undefined) params.set("id_token_hint", request.idTokenHint)
  if (request.loginHint !== undefined) params.set("login_hint", request.loginHint)
  params.set("response_type", "code")
  params.set("redirect_uri", request.redirectUri ?? REDIRECT_URI)
  params.set("scope", SCOPE)
  params.set("resource", RESOURCE)
  params.set("state", request.state)
  params.set("nonce", request.nonce)
  params.set("code_challenge_method", "S256")
  params.set("code_challenge", request.challenge)
  return url.toString()
}
