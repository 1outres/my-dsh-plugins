import { z } from "zod"
import { type ExchangeTokens, RESOURCE, TOKEN_URL, type TokenSet } from "../contract"
import { type FetchLike, REQUEST_TIMEOUT_MS, requestSignal } from "../http"

const TERMINAL_REFRESH_ERRORS = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
])

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().int().positive(),
  scope: z.string().min(1),
  id_token: z.string().min(1).optional(),
  refresh_token: z.string().min(1).optional(),
  earliest_refresh_at: z.number().optional(),
})

interface TokenErrorFacts {
  readonly oauthError?: string
  readonly status?: number
  readonly network?: boolean
}

export class TokenRequestError extends Error {
  readonly oauthError: string | undefined
  readonly status: number | undefined
  readonly network: boolean
  readonly terminal: boolean

  constructor(message: string, facts: TokenErrorFacts) {
    super(message)
    this.name = "TokenRequestError"
    this.oauthError = facts.oauthError
    this.status = facts.status
    this.network = facts.network ?? false
    this.terminal = facts.oauthError !== undefined && TERMINAL_REFRESH_ERRORS.has(facts.oauthError)
  }
}

function readErrorCode(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined
  const record = body as Record<string, unknown>
  if (typeof record.error === "string" && record.error.length > 0) return record.error
  if (typeof record.error === "object" && record.error !== null) {
    const nested = record.error as Record<string, unknown>
    if (typeof nested.code === "string" && nested.code.length > 0) return nested.code
  }
  if (typeof record.code === "string" && record.code.length > 0) return record.code
  return undefined
}

function describeFailure(oauthError: string | undefined, status: number | undefined): string {
  if (oauthError !== undefined) return `ChatGPT token request failed (${oauthError})`
  if (status !== undefined) return `ChatGPT token request failed (HTTP ${status})`
  return "ChatGPT token request failed"
}

export interface ExchangeCodeInput {
  readonly code: string
  readonly verifier: string
  readonly redirectUri: string
  readonly clientId: string
}

export interface RefreshInput {
  readonly refreshToken: string
  readonly clientId: string
}

export interface TokenClient {
  exchangeCode(input: ExchangeCodeInput, signal?: AbortSignal): Promise<ExchangeTokens>
  refresh(input: RefreshInput, signal?: AbortSignal): Promise<TokenSet>
}

export interface TokenClientOptions {
  readonly fetch: FetchLike
  readonly now: () => number
  readonly tokenUrl?: string
  readonly timeoutMs?: number
}

export function createTokenClient(options: TokenClientOptions): TokenClient {
  const tokenUrl = options.tokenUrl ?? TOKEN_URL
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS

  async function postForm(
    body: URLSearchParams,
    signal: AbortSignal | undefined,
  ): Promise<{ parsed: unknown; status: number }> {
    let response: Response
    try {
      response = await options.fetch(tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: requestSignal(signal, timeoutMs),
      })
    } catch {
      throw new TokenRequestError(describeFailure(undefined, undefined), { network: true })
    }
    let parsed: unknown
    try {
      parsed = await response.json()
    } catch {
      parsed = undefined
    }
    if (!response.ok) {
      const oauthError = readErrorCode(parsed)
      throw new TokenRequestError(describeFailure(oauthError, response.status), {
        status: response.status,
        ...(oauthError === undefined ? {} : { oauthError }),
      })
    }
    if (parsed === undefined) {
      throw new TokenRequestError(describeFailure(undefined, response.status), {
        status: response.status,
      })
    }
    const oauthError = readErrorCode(parsed)
    if (oauthError !== undefined) {
      throw new TokenRequestError(describeFailure(oauthError, response.status), {
        status: response.status,
        oauthError,
      })
    }
    return { parsed, status: response.status }
  }

  function parseTokenSet(parsed: unknown, status: number): TokenSet {
    const result = tokenResponseSchema.safeParse(parsed)
    if (!result.success) {
      throw new TokenRequestError(describeFailure(undefined, status), { status })
    }
    const value = result.data
    return {
      accessToken: value.access_token,
      ...(value.refresh_token === undefined ? {} : { refreshToken: value.refresh_token }),
      ...(value.id_token === undefined ? {} : { idToken: value.id_token }),
      expiresAt: options.now() + value.expires_in * 1000,
      scopes: value.scope.split(/\s+/u).filter(Boolean),
    }
  }

  return {
    async exchangeCode(input, signal) {
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code: input.code,
        code_verifier: input.verifier,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        resource: RESOURCE,
      })
      const { parsed, status } = await postForm(body, signal)
      const tokens = parseTokenSet(parsed, status)
      if (tokens.refreshToken === undefined || tokens.idToken === undefined) {
        throw new TokenRequestError(describeFailure(undefined, status), { status })
      }
      return { ...tokens, refreshToken: tokens.refreshToken, idToken: tokens.idToken }
    },
    async refresh(input, signal) {
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: input.refreshToken,
        client_id: input.clientId,
        resource: RESOURCE,
      })
      const { parsed, status } = await postForm(body, signal)
      return parseTokenSet(parsed, status)
    },
  }
}
