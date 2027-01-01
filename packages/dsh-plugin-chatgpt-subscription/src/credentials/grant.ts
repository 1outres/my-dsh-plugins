import { type CredentialRecord, credentialKey } from "@deepseek-ai/dsh-credentials"
import { z } from "zod"
import { type Grant, PROVIDER_ID } from "../contract"

export const ACCOUNT_KEY = credentialKey(PROVIDER_ID, "account")

export const grantPayloadSchema = z.strictObject({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  clientId: z.string().min(1),
  subject: z.string().min(1),
  email: z.string().min(1).nullable(),
  idToken: z.string().min(1).optional(),
  expiresAt: z.number().int().nonnegative(),
  scopes: z.array(z.string().min(1)),
})

export class InvalidGrantRecordError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvalidGrantRecordError"
  }
}

export function parseGrantRecord(record: CredentialRecord | undefined): Grant | undefined {
  if (record === undefined) return undefined
  if (record.kind !== "grant") {
    throw new InvalidGrantRecordError("The stored ChatGPT subscription credential is not a grant")
  }
  const result = grantPayloadSchema.safeParse(record.payload)
  if (!result.success) {
    throw new InvalidGrantRecordError("The stored ChatGPT subscription credential is invalid")
  }
  return result.data
}
