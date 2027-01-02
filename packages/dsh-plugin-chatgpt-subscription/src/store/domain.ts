import { defineDomain } from "@deepseek-ai/dsh-storage-domain"
import { z } from "zod"
import type { Registration } from "../contract"
import { type CatalogSnapshot, catalogSnapshotSchema } from "../models/schema"
import { createHostId } from "../oauth/pkce"

const HOST_KEY = "host"
const REGISTRATION_KEY = "registration"
const CATALOG_KEY = "catalog"
const SESSION_KEY = "session"

const hostRecordSchema = z.strictObject({
  id: z
    .string()
    .regex(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u),
})

const registrationRecordSchema = z.strictObject({
  clientId: z.string().min(1),
  subject: z.string().min(1),
  email: z.string().min(1).nullable(),
})

const sessionRecordSchema = z.strictObject({
  expired: z.boolean(),
  revocationUnconfirmed: z.boolean().default(false),
})

const stateRecordSchema = z.union([
  hostRecordSchema,
  registrationRecordSchema,
  catalogSnapshotSchema,
  sessionRecordSchema,
])

export type StateRecord = z.infer<typeof stateRecordSchema>

export const STATE_DOMAIN = defineDomain({
  name: "chatgpt_subscription",
  version: 1,
  tables: { state: { valueSchema: stateRecordSchema } },
})

export interface StateTable {
  get(key: string): unknown
  put(key: string, value: StateRecord): Promise<void>
  delete(key: string): Promise<boolean>
}

export interface SessionState {
  readonly expired: boolean
  readonly revocationUnconfirmed: boolean
}

export interface AccountStore {
  hostId(): Promise<string>
  registration(): Promise<Registration | undefined>
  saveRegistration(registration: Registration): Promise<void>
  catalog(): Promise<CatalogSnapshot | undefined>
  saveCatalog(catalog: CatalogSnapshot): Promise<void>
  clearCatalog(): Promise<void>
  session(): Promise<SessionState>
  setExpired(expired: boolean): Promise<void>
  setRevocationUnconfirmed(unconfirmed: boolean): Promise<void>
}

export interface AccountStoreOptions {
  readonly newHostId?: () => string
}

function parseStored<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error("The stored ChatGPT subscription record is invalid")
  return result.data
}

export function createAccountStore(
  table: StateTable,
  options: AccountStoreOptions = {},
): AccountStore {
  const newHostId = options.newHostId ?? createHostId
  let hostPromise: Promise<string> | undefined

  function currentSession(): SessionState {
    const stored = table.get(SESSION_KEY)
    if (stored === undefined) return { expired: false, revocationUnconfirmed: false }
    return parseStored(sessionRecordSchema, stored)
  }

  async function loadOrCreateHostId(): Promise<string> {
    const existing = table.get(HOST_KEY)
    if (existing !== undefined) return parseStored(hostRecordSchema, existing).id
    const id = newHostId()
    await table.put(HOST_KEY, { id })
    return id
  }

  return {
    hostId() {
      if (hostPromise === undefined) {
        hostPromise = loadOrCreateHostId().catch((error: unknown) => {
          hostPromise = undefined
          throw error
        })
      }
      return hostPromise
    },
    async registration() {
      const stored = table.get(REGISTRATION_KEY)
      if (stored === undefined) return undefined
      return parseStored(registrationRecordSchema, stored)
    },
    async saveRegistration(registration) {
      await table.put(REGISTRATION_KEY, registration)
    },
    async catalog() {
      const stored = table.get(CATALOG_KEY)
      if (stored === undefined) return undefined
      return parseStored(catalogSnapshotSchema, stored)
    },
    async saveCatalog(catalog) {
      await table.put(CATALOG_KEY, catalog)
    },
    async clearCatalog() {
      await table.delete(CATALOG_KEY)
    },
    async session() {
      return currentSession()
    },
    async setExpired(expired) {
      await table.put(SESSION_KEY, { ...currentSession(), expired })
    },
    async setRevocationUnconfirmed(unconfirmed) {
      await table.put(SESSION_KEY, { ...currentSession(), revocationUnconfirmed: unconfirmed })
    },
  }
}
