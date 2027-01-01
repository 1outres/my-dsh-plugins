import { createHash, randomBytes, randomUUID } from "node:crypto"
import type { AttemptSecrets } from "../contract"

export function createVerifier(): string {
  return randomBytes(64).toString("base64url")
}

export function challengeOf(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url")
}

export function createSecrets(): AttemptSecrets {
  const verifier = createVerifier()
  return {
    state: randomBytes(32).toString("base64url"),
    nonce: randomBytes(32).toString("base64url"),
    verifier,
    challenge: challengeOf(verifier),
  }
}

export function createHostId(): string {
  return `urn:uuid:${randomUUID()}`
}
