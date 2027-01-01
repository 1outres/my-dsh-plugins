import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto"

export type TestJwk = JsonWebKey & {
  kid: string
  use?: string
  alg?: string
}

export interface TestKey {
  readonly privateKey: KeyObject
  readonly jwk: TestJwk
}

export function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url")
}

export function createTestKey(kid = "test-key"): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const jwk = publicKey.export({ format: "jwk" }) as unknown as TestJwk
  return { privateKey, jwk: { ...jwk, kid, use: "sig", alg: "RS256" } }
}

export function signJwt(
  payload: object,
  key: TestKey,
  header: object = { alg: "RS256", kid: key.jwk.kid, typ: "JWT" },
): string {
  const encodedHeader = base64url(JSON.stringify(header))
  const encodedPayload = base64url(JSON.stringify(payload))
  const signingInput = `${encodedHeader}.${encodedPayload}`
  const signer = createSign("RSA-SHA256")
  signer.update(signingInput)
  const signature = signer.sign(key.privateKey).toString("base64url")
  return `${signingInput}.${signature}`
}

export function idTokenPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return {
    iss: "https://auth.openai.com",
    aud: ["oaiapp_test"],
    sub: "subject-1",
    nonce: "nonce-1",
    email: "user@example.com",
    email_verified: true,
    iat: now,
    exp: now + 3600,
    ...overrides,
  }
}
