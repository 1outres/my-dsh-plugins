import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { createIdTokenVerifier } from "../../src/oauth/id-token"
import { createTestKey, idTokenPayload, signJwt } from "../support/jwt"

const NOW_MS = 1_700_000_000_000
const NOW_S = Math.floor(NOW_MS / 1000)
const CLIENT_ID = "oaiapp_test"
const NONCE = "nonce-1"

function payload(overrides: Record<string, unknown> = {}) {
  return idTokenPayload({
    iat: NOW_S,
    exp: NOW_S + 3600,
    aud: [CLIENT_ID],
    nonce: NONCE,
    ...overrides,
  })
}

function verifierWith(keys: JsonWebKey[]) {
  const fetchJwks = vi.fn(async () => ({ keys }))
  const verifier = createIdTokenVerifier({ fetchJwks, now: () => NOW_MS })
  return { verifier, fetchJwks }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe("id token verifier", () => {
  it("accepts a valid token and returns its identity", async () => {
    const key = createTestKey()
    const { verifier } = verifierWith([key.jwk])
    const token = signJwt(payload(), key)
    const claims = await verifier.verify(token, { clientId: CLIENT_ID, nonce: NONCE })
    expect(claims).toMatchObject({
      sub: "subject-1",
      email: "user@example.com",
      iss: "https://auth.openai.com",
      nonce: NONCE,
    })
  })

  it("returns a null email when the claim is missing", async () => {
    const key = createTestKey()
    const { verifier } = verifierWith([key.jwk])
    const token = signJwt(payload({ email: undefined }), key)
    const claims = await verifier.verify(token, { clientId: CLIENT_ID, nonce: NONCE })
    expect(claims.email).toBeNull()
  })

  it("caches the key set and refetches on an unknown key id", async () => {
    const first = createTestKey("key-1")
    const second = createTestKey("key-2")
    let calls = 0
    const fetchJwks = vi.fn(async () => {
      calls += 1
      return { keys: calls === 1 ? [first.jwk] : [first.jwk, second.jwk] }
    })
    const verifier = createIdTokenVerifier({ fetchJwks, now: () => NOW_MS })
    await verifier.verify(signJwt(payload(), first), { clientId: CLIENT_ID, nonce: NONCE })
    await verifier.verify(signJwt(payload(), first), { clientId: CLIENT_ID, nonce: NONCE })
    expect(fetchJwks).toHaveBeenCalledTimes(1)
    await verifier.verify(signJwt(payload(), second), { clientId: CLIENT_ID, nonce: NONCE })
    expect(fetchJwks).toHaveBeenCalledTimes(2)
  })

  it.each([
    [
      "a wrong signature",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload(), createTestKey(), { alg: "RS256", kid: key.jwk.kid }),
    ],
    [
      "a wrong issuer",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload({ iss: "https://other.example" }), key),
    ],
    [
      "a wrong audience",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ aud: ["oaiapp_other"] }), key),
    ],
    [
      "an expired token",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ exp: NOW_S - 10 }), key),
    ],
    [
      "a wrong nonce",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ nonce: "other" }), key),
    ],
    [
      "a missing nonce",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ nonce: undefined }), key),
    ],
    [
      "a missing subject",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ sub: undefined }), key),
    ],
    [
      "a future issued-at",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload({ iat: NOW_S + 60 }), key),
    ],
    [
      "an HS256 header",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload(), key, { alg: "HS256", kid: key.jwk.kid }),
    ],
    [
      "a none header",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload(), key, { alg: "none" }),
    ],
    [
      "a missing key id",
      (key: ReturnType<typeof createTestKey>) => signJwt(payload(), key, { alg: "RS256" }),
    ],
    [
      "an unknown key id",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload(), key, { alg: "RS256", kid: "unknown" }),
    ],
    [
      "a mismatched azp",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload({ aud: [CLIENT_ID, "oaiapp_other"], azp: "oaiapp_other" }), key),
    ],
    [
      "a mismatched azp beside one audience",
      (key: ReturnType<typeof createTestKey>) =>
        signJwt(payload({ aud: CLIENT_ID, azp: "oaiapp_other" }), key),
    ],
  ])("rejects %s", async (_name, makeToken) => {
    const key = createTestKey()
    const { verifier } = verifierWith([key.jwk])
    const token = makeToken(key)
    const failure = await verifier
      .verify(token, { clientId: CLIENT_ID, nonce: NONCE })
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(String((failure as Error).message)).not.toContain(token)
  })

  it("accepts a matching azp beside multiple audiences", async () => {
    const key = createTestKey()
    const { verifier } = verifierWith([key.jwk])
    const token = signJwt(payload({ aud: [CLIENT_ID, "oaiapp_other"], azp: CLIENT_ID }), key)
    await expect(
      verifier.verify(token, { clientId: CLIENT_ID, nonce: NONCE }),
    ).resolves.toMatchObject({ sub: "subject-1" })
  })

  it("rejects a key that is not meant for signatures", async () => {
    const key = createTestKey()
    const { verifier } = verifierWith([{ ...key.jwk, use: "enc" }])
    await expect(
      verifier.verify(signJwt(payload(), key), { clientId: CLIENT_ID, nonce: NONCE }),
    ).rejects.toThrow()
  })

  it("rejects a key that does not allow verification", async () => {
    const key = createTestKey()
    const { verifier } = verifierWith([{ ...key.jwk, key_ops: ["encrypt"] }])
    await expect(
      verifier.verify(signJwt(payload(), key), { clientId: CLIENT_ID, nonce: NONCE }),
    ).rejects.toThrow()
  })

  it("rejects a key shorter than 2048 bits", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 1024 })
    const jwk = {
      ...(publicKey.export({ format: "jwk" }) as JsonWebKey),
      kid: "small",
      use: "sig",
      alg: "RS256",
    }
    const key = { privateKey, jwk }
    const { verifier } = verifierWith([jwk])
    await expect(
      verifier.verify(signJwt(payload(), key), { clientId: CLIENT_ID, nonce: NONCE }),
    ).rejects.toThrow()
  })

  it("rejects a malformed key set", async () => {
    const fetchJwks = vi.fn(async () => ({ notKeys: [] }))
    const verifier = createIdTokenVerifier({ fetchJwks, now: () => NOW_MS })
    const key = createTestKey()
    await expect(
      verifier.verify(signJwt(payload(), key), { clientId: CLIENT_ID, nonce: NONCE }),
    ).rejects.toThrow()
  })

  it("does not fail another caller when one caller aborts a shared key request", async () => {
    const key = createTestKey()
    const gate = deferred<{ keys: JsonWebKey[] }>()
    const fetchJwks = vi.fn(() => gate.promise)
    const verifier = createIdTokenVerifier({ fetchJwks, now: () => NOW_MS })
    const token = signJwt(payload(), key)
    const controller = new AbortController()
    const first = verifier.verify(token, { clientId: CLIENT_ID, nonce: NONCE }, controller.signal)
    const second = verifier.verify(token, { clientId: CLIENT_ID, nonce: NONCE })
    controller.abort()
    await expect(first).rejects.toThrow(/aborted/u)
    gate.resolve({ keys: [key.jwk] })
    await expect(second).resolves.toMatchObject({ sub: "subject-1" })
    expect(fetchJwks).toHaveBeenCalledTimes(1)
  })

  it("does not start a key request when the caller is already aborted", async () => {
    const fetchJwks = vi.fn(async () => {
      throw new Error("jwks fetch failed")
    })
    const verifier = createIdTokenVerifier({ fetchJwks, now: () => NOW_MS })
    const key = createTestKey()
    const controller = new AbortController()
    controller.abort()
    await expect(
      verifier.verify(
        signJwt(payload(), key),
        { clientId: CLIENT_ID, nonce: NONCE },
        controller.signal,
      ),
    ).rejects.toThrow(/aborted/u)
    expect(fetchJwks).not.toHaveBeenCalled()
  })
})
