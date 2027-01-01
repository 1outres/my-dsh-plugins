import type { AuthContext, CredentialStore } from "@earendil-works/pi-ai"

const WRITE_REFUSED = "chatgpt-subscription does not store pi-ai credentials"

export const PI_CREDENTIAL_STORE: CredentialStore = {
  async read() {
    return undefined
  },
  async list() {
    return []
  },
  async modify() {
    throw new Error(WRITE_REFUSED)
  },
  async delete() {
    throw new Error(WRITE_REFUSED)
  },
}

export const PI_AUTH_CONTEXT: AuthContext = {
  async env() {
    return undefined
  },
  async fileExists() {
    return false
  },
}
