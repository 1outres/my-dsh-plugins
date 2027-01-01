import { createPublicKey, type KeyObject, timingSafeEqual, verify } from "node:crypto"
import { z } from "zod"
import { type IdTokenClaims, ISSUER } from "../contract"

const MAX_TOKEN_LENGTH = 65_536
const CLOCK_SKEW_SECONDS = 5
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000
const BASE64URL = /^[A-Za-z0-9_-]+$/u

const jwkSchema = z.object({
  kid: z.string().min(1),
  kty: z.string().min(1),
  use: z.string().optional(),
  alg: z.string().optional(),
  key_ops: z.array(z.string()).optional(),
  n: z.string().min(1).optional(),
  e: z.string().min(1).optional(),
})

const jwksSchema = z.object({ keys: z.array(jwkSchema) })

type Jwk = z.infer<typeof jwkSchema>

export class IdTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IdTokenError"
  }
}

export interface IdTokenVerifierOptions {
  readonly fetchJwks: () => Promise<unknown>
  readonly now: () => number
  readonly issuer?: string
  readonly maxAgeMs?: number
}

export interface IdTokenVerifier {
  verify(
    token: string,
    expected: { clientId: string; nonce: string },
    signal?: AbortSignal,
  ): Promise<IdTokenClaims>
}

function decodeJson(part: string): unknown {
  if (!BASE64URL.test(part)) throw new IdTokenError("ID token is malformed")
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown
  } catch {
    throw new IdTokenError("ID token is malformed")
  }
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  return timingSafeEqual(Buffer.from(left), Buffer.from(right))
}

function withCallerAbort<T>(start: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return start()
  if (signal.aborted) return Promise.reject(new IdTokenError("ID token verification aborted"))
  const promise = start()
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new IdTokenError("ID token verification aborted"))
    if (signal.aborted) onAbort()
    else signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function publicKeyOf(jwk: Jwk): KeyObject {
  if (jwk.kty !== "RSA") throw new IdTokenError("Signing key is not an RSA key")
  if (jwk.use !== undefined && jwk.use !== "sig") {
    throw new IdTokenError("Signing key is not for signatures")
  }
  if (jwk.alg !== undefined && jwk.alg !== "RS256") {
    throw new IdTokenError("Signing key uses another algorithm")
  }
  if (jwk.key_ops !== undefined && !jwk.key_ops.includes("verify")) {
    throw new IdTokenError("Signing key does not allow verification")
  }
  if (jwk.n === undefined || jwk.e === undefined) {
    throw new IdTokenError("Signing key is incomplete")
  }
  let key: KeyObject
  try {
    key = createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: "jwk" })
  } catch {
    throw new IdTokenError("Signing key is invalid")
  }
  const modulusLength = key.asymmetricKeyDetails?.modulusLength
  if (modulusLength === undefined || modulusLength < 2048) {
    throw new IdTokenError("Signing key is too small")
  }
  return key
}

function validateClaims(
  payload: Record<string, unknown>,
  issuer: string,
  expected: { clientId: string; nonce: string },
  nowMs: number,
): IdTokenClaims {
  if (payload.iss !== issuer) throw new IdTokenError("ID token issuer does not match")
  const rawAudience = payload.aud
  const audiences =
    typeof rawAudience === "string"
      ? [rawAudience]
      : Array.isArray(rawAudience) && rawAudience.every((entry) => typeof entry === "string")
        ? (rawAudience as string[])
        : undefined
  if (audiences === undefined || !audiences.includes(expected.clientId)) {
    throw new IdTokenError("ID token audience does not match")
  }
  if ((audiences.length > 1 || payload.azp !== undefined) && payload.azp !== expected.clientId) {
    throw new IdTokenError("ID token authorized party does not match")
  }
  const nowSeconds = nowMs / 1000
  if (
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= nowSeconds - CLOCK_SKEW_SECONDS
  ) {
    throw new IdTokenError("ID token is expired")
  }
  if (
    typeof payload.iat !== "number" ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSeconds + CLOCK_SKEW_SECONDS
  ) {
    throw new IdTokenError("ID token issue time is invalid")
  }
  if (typeof payload.nonce !== "string" || !safeEqual(payload.nonce, expected.nonce)) {
    throw new IdTokenError("ID token nonce does not match")
  }
  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    throw new IdTokenError("ID token subject is missing")
  }
  const email = typeof payload.email === "string" && payload.email.length > 0 ? payload.email : null
  return {
    sub: payload.sub,
    email,
    iss: issuer,
    aud: typeof rawAudience === "string" ? rawAudience : [...audiences],
    exp: payload.exp,
    iat: payload.iat,
    nonce: payload.nonce,
  }
}

export function createIdTokenVerifier(options: IdTokenVerifierOptions): IdTokenVerifier {
  const issuer = options.issuer ?? ISSUER
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  let cached: { keys: Jwk[]; fetchedAt: number } | undefined
  let inflight: Promise<Jwk[]> | undefined

  async function loadKeys(): Promise<Jwk[]> {
    if (inflight !== undefined) return inflight
    const pending = (async () => {
      const raw = await options.fetchJwks()
      const parsed = jwksSchema.safeParse(raw)
      if (!parsed.success) throw new IdTokenError("Signing key set is invalid")
      cached = { keys: parsed.data.keys, fetchedAt: options.now() }
      return parsed.data.keys
    })()
    inflight = pending
    try {
      return await pending
    } finally {
      if (inflight === pending) inflight = undefined
    }
  }

  async function keysFor(kid: string): Promise<Jwk[]> {
    if (cached !== undefined && options.now() - cached.fetchedAt < maxAgeMs) {
      const fresh = cached.keys.filter((key) => key.kid === kid)
      if (fresh.length > 0) return fresh
    }
    const keys = await loadKeys()
    return keys.filter((key) => key.kid === kid)
  }

  return {
    async verify(token, expected, signal) {
      if (token.length > MAX_TOKEN_LENGTH) throw new IdTokenError("ID token is too large")
      const parts = token.split(".")
      if (parts.length !== 3) throw new IdTokenError("ID token is malformed")
      const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string]
      const header = decodeJson(encodedHeader)
      if (typeof header !== "object" || header === null) {
        throw new IdTokenError("ID token header is invalid")
      }
      const headerRecord = header as Record<string, unknown>
      if (headerRecord.alg !== "RS256") {
        throw new IdTokenError("ID token uses an unsupported algorithm")
      }
      if (typeof headerRecord.kid !== "string" || headerRecord.kid.length === 0) {
        throw new IdTokenError("ID token has no key id")
      }
      const kid = headerRecord.kid
      const payload = decodeJson(encodedPayload)
      if (typeof payload !== "object" || payload === null) {
        throw new IdTokenError("ID token payload is invalid")
      }
      if (!BASE64URL.test(encodedSignature)) throw new IdTokenError("ID token is malformed")
      const keys = await withCallerAbort(() => keysFor(kid), signal)
      if (keys.length !== 1) throw new IdTokenError("Signing key is unknown or ambiguous")
      const publicKey = publicKeyOf(keys[0] as Jwk)
      const valid = verify(
        "sha256",
        Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8"),
        publicKey,
        Buffer.from(encodedSignature, "base64url"),
      )
      if (!valid) throw new IdTokenError("ID token signature is invalid")
      return validateClaims(payload as Record<string, unknown>, issuer, expected, options.now())
    },
  }
}
